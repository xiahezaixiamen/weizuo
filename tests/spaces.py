"""End-to-end room, memory, backup and local voice checks with synthetic data."""
from functools import partial
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import sync_playwright, expect
from group_chat import QuietHandler


def check(browser, url, folder):
    p = browser.new_page(viewport={"width": 1280, "height": 840})
    presets = Path(__file__).resolve().parents[1] / "web" / "roles.json"
    people = [{key: role[key] for key in ("id", "name", "tone", "title")}
              for role in json.loads(presets.read_text(encoding="utf-8"))]
    for role in people:
        role.update(persona="虚构测试角色", memory="旧版手写记忆" if role["id"] == "tang" else "")
    p.add_init_script("if (!localStorage.getItem('weizuo.roles')) "
                      "localStorage.setItem('weizuo.roles', JSON.stringify(" + json.dumps(people) + "));")
    errors, requests, replies = [], [], []
    p.on("pageerror", lambda error: errors.append(str(error)))
    p.on("dialog", lambda d: d.accept())
    p.add_init_script("""
        const timer = setTimeout;
        window.setTimeout = (fn, delay, ...args) => timer(fn, Math.min(18,delay), ...args);
        window.spoken = [];
        window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
        Object.defineProperty(window, 'speechSynthesis', {value: {
            getVoices: () => [{lang:'zh-CN', name:'本机测试', voiceURI:'test', localService:true},
                              {lang:'zh-CN', name:'外部测试', voiceURI:'external', localService:false}],
            speak: s => {window.spoken.push([s.text, s.voice.voiceURI, s.pitch]); queueMicrotask(()=>s.onend());},
            cancel: () => {}
        }});
        window.SpeechRecognition = class {
            start(){this.onresult({results:[[{transcript:'听写测试'}]]}); this.onend();}
            abort(){} stop(){}
        };
        if (!localStorage.getItem('fixture')) {
          localStorage.setItem('fixture','1');
          localStorage.setItem('weizuo.key','test-credential-do-not-export');
          localStorage.setItem('weizuo.chat', JSON.stringify([{name:'我',text:'从旧版迁来的消息',time:1,tone:'me'}]));
          localStorage.setItem('weizuo.conversations', JSON.stringify({items:[{id:'legacy',title:'旧版会话'}],selected:'legacy'}));
        }
    """)

    def mock(route):
        requests.append(route.request.post_data_json["messages"])
        assert replies
        route.fulfill(json={"choices": [{"message": {"content": json.dumps(replies.pop(0), ensure_ascii=False)}}]})

    p.route("https://api.deepseek.com/**", mock)
    p.goto(url)
    loc = p.locator

    def click(selector):
        loc(selector).click(timeout=4000)

    def send(text, *items):
        replies.extend(items)
        loc("#draft").fill(text)
        with p.expect_request("https://api.deepseek.com/chat/completions", timeout=4000):
            click("#send")
        expect(loc("#stop")).to_be_hidden()
        assert not replies and not errors, (replies, errors)

    def library(scope):
        click("#open-library")
        click('[data-scope=' + scope + ']')

    def export(selector, name):
        with p.expect_download(timeout=5000) as download:
            click(selector)
        file = folder / name
        download.value.save_as(file)
        text = file.read_text(encoding="utf-8")
        assert "test-credential-do-not-export" not in text and "仅供临时参考" not in text
        return file, json.loads(text)

    def upload(file):
        loc("#file-in").set_input_files(str(file))
        expect(loc("#restore-preview")).to_be_visible()
        click("#confirm-import")
        expect(loc("#backup")).not_to_be_visible()

    expect(loc("#room-name")).to_have_text("日常客厅")
    expect(loc("#messages")).to_contain_text("从旧版迁来的消息")
    click("#open-personal")
    loc("#personal-notes").fill("仅供临时参考")
    click("#personal-apply")
    click("#members button:first-child")
    expect(loc("#memory")).to_have_value("旧版手写记忆")
    assert not p.evaluate("JSON.parse(localStorage.getItem('weizuo.roles')).some(r => r.memory)")
    loc("#memory").fill("仅限旧房间")
    click("#role-extra summary")
    loc("#nickname").fill("小测试")
    loc("#voice-name").select_option("test")
    expect(loc("#voice-name")).not_to_contain_text("外部测试")
    loc("#voice-mood").select_option("轻快")
    click("#try-voice")
    assert p.evaluate("spoken[0][1] === 'test' && spoken[0][2] > 1")
    click("#role-form .primary")
    click("#voice")
    click("#join-voice")
    click("#dictate")
    expect(loc("#draft")).to_have_value("听写测试")
    assert not requests
    send("@阿棠 @林序 我喜欢清茶", {"text": "好呀", "remember": "我喜欢清茶"},
         {"text": "我有另一个建议", "replyTo": "阿棠", "stance": "补充"})
    assert "仅限旧房间" in str(requests[-2]) and "小测试" in str(requests[-2])
    assert "仅限旧房间" not in str(requests[-1])
    assert p.evaluate("spoken.slice(1).map(s=>s[0])") == ["好呀", "我有另一个建议"]
    click("#hangup")
    library("relation")
    expect(loc("#network line")).to_have_count(1)
    expect(loc("#facts")).to_contain_text("补充")
    click("#facts summary")
    expect(loc("#facts")).to_contain_text("查看原话")
    click("#library .close")
    click("#messages article:last-child .pin")
    loc("#fact-text").fill("群里约好周五集合")
    click("#fact-form .primary")
    library("user")
    click("#new-fact")
    loc("#fact-text").fill("只想告诉林序")
    loc("#audience input").nth(1).check()
    click("#fact-form .primary")
    click("#library .close")
    click("#new-chat")
    send("@阿棠 @林序 换了会话", {"text": "早上好"}, {"text": "你好"})
    assert "我喜欢清茶" in str(requests[-2]) and "只想告诉林序" not in str(requests[-2])
    assert "只想告诉林序" in str(requests[-1]) and "我喜欢清茶" not in str(requests[-1])
    assert all("群里约好周五集合" in str(req) and "仅供临时参考" not in str(req) for req in requests[-2:])
    library("user")
    click("#facts .fact-actions button:first-child")
    loc("#audience input").nth(1).uncheck()
    click("#fact-form .primary")
    expect(loc("#fact-error")).to_contain_text("指定至少一位")
    loc("#audience input").first.check()
    click("#fact-form .primary")
    click("#library .close")
    send("@阿棠 @林序 确认一下", {"text": "收到"}, {"text": "好的"})
    assert "只想告诉林序" in str(requests[-2]) and "只想告诉林序" not in str(requests[-1])
    assert "我喜欢清茶" in str(requests[-2])
    library("role")
    click("#facts .fact-actions button:first-child")
    loc("#fact-text").fill("我现在只喝牛奶")
    click("#fact-form .primary")
    click("#facts summary")
    expect(loc("#facts")).to_contain_text("我喜欢清茶")
    click("#facts details button")
    expect(loc("#conversation-title")).to_have_text("旧版会话")
    send("@阿棠 喝什么", {"text": "试试吧"})
    assert "我现在只喝牛奶" in str(requests[-1]) and "我喜欢清茶" not in str(requests[-1])
    library("role")
    click("#facts .fact-actions button:last-child")
    click("#library .close")
    send("@阿棠 再看看", {"text": "想想看"})
    assert "我现在只喝牛奶" not in str(requests[-1]) and "我喜欢清茶" not in str(requests[-1])
    click("#open-rooms")
    click("#create-room")
    loc("#room-preset").select_option(label="自习室")
    loc("#space-members input").first.check()
    click("#room-form .primary")
    expect(loc("#room-name")).to_have_text("自习室")
    expect(loc("#messages")).to_be_empty()
    send("@阿棠 说说今天的计划", {"text": "一起学习吧"})
    assert "学习目标" in str(requests[-1])
    assert all(x not in str(requests[-1]) for x in ["群里约好周五集合", "仅限旧房间", "仅供临时参考", "只想告诉林序"])
    click("#members button:first-child")
    card, data = export("#export-card", "card.json")
    assert data["kind"] == "card" and "memory" not in data["roles"][0]
    click("#profile .close")
    click("#open-backup")
    full, data = export("#export-all", "backup.json")
    assert len(data["rooms"]) == 2 and "logs" not in data
    single, data = export("#export-room", "single.json")
    assert len(data["rooms"]) == 1 and "仅限旧房间" not in str(data)
    assert len(data["roles"]) == 3
    damaged = folder / "broken.json"
    damaged.write_text('{"app":"weizuo","version":1,"roles":[]}', encoding="utf-8")
    loc("#file-in").set_input_files(str(damaged))
    expect(loc("#backup-status")).to_contain_text("格式无效")
    expect(loc("#restore-preview")).to_be_hidden()
    upload(card)
    expect(loc("#members button")).to_have_count(4)
    click("#open-backup")
    # Simulate a failed final write after new histories have already been stored.
    before = p.evaluate("JSON.stringify({...localStorage})")
    p.evaluate("""() => {
        window.origSet = Storage.prototype.setItem;
        Storage.prototype.setItem = function(k, v) {
            if (k === "weizuo.conversations") throw new DOMException("Full", "QuotaExceededError");
            return window.origSet.call(this, k, v);
        };
    }""")
    loc("#file-in").set_input_files(str(single))
    expect(loc("#restore-preview")).to_be_visible()
    click("#confirm-import")
    expect(loc("#backup-status")).to_contain_text("恢复失败")
    p.evaluate("() => { Storage.prototype.setItem = window.origSet; }")
    assert json.loads(p.evaluate("JSON.stringify({...localStorage})")) == json.loads(before)
    click("#dismiss-import")
    upload(single)
    expect(loc("#room-name")).to_have_text("自习室2")
    expect(loc("#messages")).to_contain_text("一起学习吧")
    click("#open-backup")
    upload(full)
    expect(loc("#room-name")).to_have_text("日常客厅2")
    assert p.evaluate("JSON.parse(localStorage.getItem('weizuo.conversations')).rooms.length") == 5
    assert p.evaluate("localStorage.getItem('weizuo.key')") == "test-credential-do-not-export"
    click("#open-backup")
    expect(loc(".snapshot").first).to_be_visible()
    assert p.evaluate("document.querySelectorAll('.snapshot').length") <= 3
    click(".snapshot:first-child button")
    click("#confirm-import")
    expect(loc("#backup")).not_to_be_visible()
    click("#open-rooms")
    click("#room-list .room-row:last-child button:last-child")
    click("#delete-room")
    expect(loc("#rooms-dialog")).not_to_be_visible()
    assert not errors, errors
    p.wait_for_function("navigator.serviceWorker.controller !== null", timeout=7000)
    p.context.set_offline(True)
    p.reload()
    expect(loc("#members button").first).to_be_visible()
    expect(loc("#messages")).to_contain_text("从旧版迁来的消息")
    p.context.set_offline(False)
    assert not errors, errors
    print("Passed migration, rooms, authorized recall, relations, correction, forgetting, voice, cards, file recovery, snapshots and offline shell.")


if __name__ == "__main__":
    web = Path(__file__).resolve().parents[1] / "web"
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(web)))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with TemporaryDirectory() as tmp, sync_playwright() as pw:
            chrome = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
            browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
            check(browser, f"http://127.0.0.1:{server.server_port}/", Path(tmp))
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
