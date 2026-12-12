"""End-to-end room, memory, backup and local voice checks with synthetic data."""
from functools import partial
from http.server import ThreadingHTTPServer
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import wave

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
    errors, requests, replies, tts = [], [], [], []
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
            speak: s => {
                window.spoken.push([s.text, s.voice.voiceURI, s.pitch, s.rate]);
                if (window.hold) window.held = s;
                else queueMicrotask(()=>s.onend());
            },
            cancel: () => {window.cancelled = true;}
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
        if route.request.url.endswith("/v1/tools/tts"):
            tts.append(route.request.post_data_json)
            if len(tts) == 2:
                return route.fulfill(status=402, body="test")
            audio = BytesIO()
            with wave.open(audio, "wb") as wav:
                wav.setparams((1, 2, 24000, 0, "NONE", ""))
                wav.writeframes(bytes(4800))
            return route.fulfill(content_type="audio/wav", body=audio.getvalue())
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
    loc("#voice-rate").select_option("1.25")
    expect(loc("#voice-mode")).to_have_value("auto")
    click("#try-voice")
    assert p.evaluate("spoken[0][1] === 'test' && spoken[0][2] > 1 && spoken[0][3] > 1.25")
    click("#role-form .primary")
    click("#voice")
    click("#join-voice")
    click("#dictate")
    expect(loc("#draft")).to_have_value("听写测试")
    assert not requests
    send("@阿棠 @林序 我喜欢清茶", {"text": "好呀", "remember": "我喜欢清茶", "delivery": "voice"},
         {"text": "我有另一个建议", "replyTo": "阿棠", "stance": "补充", "delivery": "text"})
    assert "仅限旧房间" in str(requests[-2]) and "小测试" in str(requests[-2])
    assert "仅限旧房间" not in str(requests[-1])
    assert '"delivery":"voice"' in requests[-1][1]["content"] and "好呀" in requests[-1][1]["content"]
    assert p.evaluate("spoken.slice(1).map(s=>s[0])") == ["好呀"]
    expect(loc(".voice-words")).to_be_hidden()
    click(".voice-toggle")
    expect(loc(".voice-words")).to_have_text("好呀")
    expect(loc(".voice-words")).to_be_visible()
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
    count = p.evaluate("spoken.length")
    send("@阿棠 说说今天的计划", {"text": "一起学习吧", "delivery": "voice", "mood": "温柔"})
    assert p.evaluate("spoken.length") == count and not tts
    p.evaluate("window.hold = true")
    click(".voice-play")
    expect(loc(".voice-play")).to_have_attribute("aria-pressed", "true")
    click(".voice-play")
    assert p.evaluate("window.cancelled")
    p.evaluate("() => { window.hold = false; window.held.onend(); }")
    expect(loc(".voice-play")).to_have_attribute("aria-pressed", "false")
    click("#voice")
    loc("#show-transcripts").check()
    click("#save-voice")
    expect(loc(".voice-words")).to_be_visible()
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
    assert data["rooms"][0]["chats"][0]["messages"][-1]["mood"] == "温柔"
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
    expect(loc(".voice-words")).to_be_visible()
    click(".voice-play")
    assert p.evaluate("spoken.at(-1)[0]") == "一起学习吧"
    click("#voice")
    loc("#voice-engine").select_option("deepseek")
    expect(loc("#voice-support")).to_contain_text("按量另计费")
    click("#save-voice")
    click("#members button:first-child")
    click("#role-extra summary")
    loc("#cloud-voice").select_option("tide")
    loc("#voice-mode").select_option("text")
    click("#role-form .primary")
    assert not tts
    click(".voice-play")
    expect(loc(".voice-play")).to_have_attribute("aria-pressed", "false")
    expect(loc(".voice-hint")).to_be_empty()
    click(".voice-play")
    expect(loc(".voice-play")).to_have_attribute("aria-pressed", "false")
    assert tts == [{"text": "一起学习吧", "voice_id": "tide", "format": "wav", "filter_markdown": True}]
    click("#open-usage")
    expect(loc("#usage-speech")).to_contain_text("10 计费字符")
    expect(loc("#usage-money")).to_have_text("≈ ¥0.0015")
    click("#usage-dialog .close")
    send("@阿棠 现在呢", {"text": "文字优先", "delivery": "voice"})
    expect(loc(".voice-message")).to_have_count(1)
    click("#members button:first-child")
    click("#role-extra summary")
    loc("#voice-mode").select_option("voice")
    click("#role-form .primary")
    send("@阿棠 然后呢", {"text": "语音优先", "delivery": "text"})
    expect(loc(".voice-message")).to_have_count(2)
    click("#messages article:last-child .voice-play")
    expect(loc(".voice-hint").last).to_contain_text("余额不足")
    expect(loc(".voice-words").last).to_be_visible()
    click("#voice")
    click("#join-voice")
    send("@阿棠 再读一次", {"text": "只读这句"})
    expect(loc(".voice-play").last).to_have_attribute("aria-pressed", "false")
    click("#open-usage")
    loc("#usage-scope").select_option(index=5)
    expect(loc("#usage-speech")).to_contain_text("8 计费字符")
    expect(loc("#usage-money")).to_have_text("≈ ¥0.0012")
    click("#usage-dialog .close")
    click("#hangup")
    click("#voice")
    loc("#voice-engine").select_option("local")
    loc("#read-text").check()
    click("#join-voice")
    send("@阿棠 @林序 试读", {"text": "前一句"}, {"text": "后一句", "delivery": "text"})
    assert p.evaluate("spoken.slice(-2).map(s=>s[0])") == ["前一句", "后一句"]
    click("#hangup")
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
    print("Passed migration, rooms, memory, mixed voice/text, playback, mocked TTS, role overrides, cards, recovery, snapshots and offline shell.")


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
