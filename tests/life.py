"""Room totals, proactive replies and simulated character lives, without real API calls."""
from functools import partial
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright, expect
from group_chat import QuietHandler


def check(browser, url):
    page = browser.new_page(viewport={"width": 1180, "height": 820})
    calls, queue, errors = [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.add_init_script("""
      const delay = setTimeout;
      window.setTimeout = (fn, ms, ...args) => delay(fn, Math.min(ms, 10), ...args);
      const every = setInterval;
      window.setInterval = (fn, ms) => ms === 15000 ? (window.tickIdle=fn) : every(fn,ms);
      localStorage.setItem('weizuo.key','synthetic');
      if (!localStorage.getItem('weizuo.roles')) localStorage.setItem('weizuo.roles',JSON.stringify([
        {id:'c',name:'小青',title:'摄影师',tone:'green',persona:'喜欢在山里散步',routine:{start:'00:00',end:'00:00',busy:false,off:false}},
        {id:'z',name:'阿竹',title:'木匠',tone:'peach',persona:'说话慢条斯理'}
      ]));
    """)

    def mock(route):
        calls.append(route.request.post_data_json["messages"])
        assert queue, "Unexpected model call"
        reply = queue.pop(0)
        content = reply if isinstance(reply, str) else json.dumps(reply, ensure_ascii=False)
        route.fulfill(json={"choices": [{"message": {"content": content}}],
                            "usage": {"prompt_tokens": 1000, "completion_tokens": 100, "prompt_cache_hit_tokens": 0}})

    page.route("https://api.deepseek.com/**", mock)
    page.goto(url)
    loc = page.locator

    def click(sel):
        loc(sel).click(timeout=5000)

    def send(text, *replies):
        queue.extend(replies)
        loc("#draft").fill(text)
        click("#send")
        expect(loc("#stop")).to_be_hidden()
        assert not queue and not errors, (queue, errors)

    def center(tab):
        click("#open-cast")
        click('[data-panel="' + tab + '"]')

    expect(loc(".member")).to_have_count(2)
    page.evaluate("window.tickIdle()")
    assert not calls
    center("bonds")
    loc("#view-other").select_option("z")
    click("#origin-editor summary")
    loc("#origin-kind").select_option("青梅竹马")
    loc("#origin-note").fill("在一条小巷长大")
    click("#origin-form button")
    loc("#episode").fill("曾去海边放风筝")
    click("#episode-form button")
    expect(loc("#dimensions .dimension")).to_have_count(10)
    expect(loc("#episodes")).to_contain_text("放风筝")
    click("#cast .close")
    send("@小青 谢谢你", {"text":"我今天去修了相机。","life":"我今天去修了相机。","replyTo":"我","stance":"认同"})
    expect(loc(".member").first).to_contain_text("愉快")
    send("@阿竹 跟小青说说", {"text":"下次我们一起去海边吧。","replyTo":"小青","like":True,"stance":"补充"})
    expect(loc(".likes")).to_contain_text("阿竹")
    send("@小青 最近呢", {"text":"我觉得还是先试拍一下。","replyTo":"我"})
    assert "虚构日常" in calls[-1][0]["content"]
    send("@阿竹 选哪台", {"text":"📷","replyTo":"小青","quote":"修了相机","stance":"质疑"})
    click("#messages article:last-child .reply-tag")
    expect(loc("#messages > :focus .bubble")).to_have_text("我今天去修了相机。")
    expect(loc("#messages .message-usage")).to_have_count(0)
    expect(loc("#usage-total")).to_contain_text("4,400 tokens")
    click("#open-library")
    click('[data-scope="relation"]')
    click("#mine-graph")
    expect(loc("#network button").last).to_have_text("我")
    expect(loc("#network line")).to_have_count(1)
    loc("#network button").first.click()
    expect(loc("#view-other")).to_have_value("")
    expect(loc("#dimensions")).to_contain_text("小青 对 我")
    click("#cast .close")
    click("#library .close")
    center("bonds")
    expect(loc("#dimensions")).to_contain_text("2 次互动")
    loc("#view-other").select_option("z")
    trust = loc("#dimensions .outlook").evaluate_all("els => els.map(e=>e.querySelectorAll('meter')[2].value)")
    assert trust[0] != trust[1], trust
    expect(loc("#episodes")).to_contain_text("首次分歧")
    click('[data-panel="people"]')
    loc(".person-details").first.click()
    expect(loc("#growth-list")).to_contain_text("生活片段")
    for w in [320, 375, 768, 1180]:
        page.set_viewport_size({"width":w,"height":800})
        for tab in ("people", "bonds", "idle"):
            click('[data-panel="' + tab + '"]')
            assert loc("#cast").evaluate("e=>e.scrollWidth<=e.clientWidth+1"), (w,tab)
    click("#cast .close")
    click("#new-chat")
    send("@全体 继续", {"text":"一起去吧","replyTo":"我"}, {"text":"好呀！","replyTo":"小青","stance":"认同"})
    assert "青梅竹马" in calls[-1][0]["content"] and "小巷" in calls[-1][0]["content"]
    expect(loc("#usage-total")).to_contain_text("6,600 tokens")
    click("#open-usage")
    for scope in ["room","today","week","month","all"]:
        loc("#usage-scope").select_option(scope)
        expect(loc("#usage-tokens")).to_have_text("2,200" if scope == "all" else "6,600")
    click("#usage-dialog .close")
    click("#open-personal")
    loc("#personal-notes").fill("下轮私人附件")
    loc("#personal-once").check()
    click("#personal-apply")
    center("idle")
    loc("#idle-on").check()
    expect(loc("#idle-social")).not_to_be_checked()
    loc("#idle-social").check()
    for field in ["#idle-start","#idle-end"]:
        loc(field).fill("00:00")
    loc("#idle-gap").select_option("5")
    loc("#idle-budget").fill("0.001")
    click("#idle-form .primary")
    click("#idle-now")
    expect(loc("#cast-status")).to_contain_text("达到今日预算")
    assert len(calls) == 6
    loc("#idle-budget").fill("0.50")
    click("#idle-form .primary")
    queue.extend([{"text":"我今天做了一只小木鸟。","life":"我今天做了一只小木鸟。"}, {"text":"可以放窗台上！","stance":"补充"}])
    click("#idle-now")
    expect(loc("#stop")).to_be_hidden()
    expect(loc(".auto-tag")).to_have_count(1)
    expect(loc(".message.mine")).to_have_count(1)
    assert len(calls) == 8 and "下轮私人附件" not in str(calls)
    send("@小青 读一下", {"text":"收到","replyTo":"我"})
    assert "下轮私人附件" in str(calls[-1])
    queue.append({"text":"我刚想起一件事。","end":True})
    page.evaluate("""() => {
      const original = Date.now;
      Date.now = () => original() + 360000;
      window.tickIdle();
    }""")
    expect(loc(".auto-tag")).to_have_count(2)
    expect(loc("#stop")).to_be_hidden()
    assert len(calls) == 10
    center("people")
    loc(".cast-person").first.locator("button").last.click()
    expect(loc("#role-name")).to_have_value("小青副本")
    expect(loc("#memory")).to_have_value("")
    loc("#background").fill("在岛上长大")
    queue.append("喜欢收集海玻璃，语气温和。")
    click("#draft-persona")
    click("#use-persona")
    expect(loc("#persona")).to_have_value("喜欢收集海玻璃，语气温和。")
    assert "在岛上长大" in str(calls[-1]) and "下轮私人附件" not in str(calls[-1])
    click("#role-form .primary")
    expect(loc(".member")).to_have_count(3)
    click("#members .member:last-child")
    with page.expect_download() as card:
        click("#export-card")
    click("#profile .close")
    click("#open-backup")
    with page.expect_download() as archive:
        click("#export-room")
    file = str(card.value.path())
    loc("#file-in").set_input_files([file, file])
    click("#confirm-import")
    expect(loc(".member")).to_have_count(5)
    click("#open-backup")
    loc("#file-in").set_input_files(str(archive.value.path()))
    click("#confirm-import")
    expect(loc("#room-name")).to_have_text("日常客厅2")
    expect(loc("#usage-total")).to_contain_text("0 tokens")
    center("bonds")
    loc("#view-other").select_option(label="阿竹")
    expect(loc("#dimensions")).to_contain_text("青梅竹马")
    expect(loc("#episodes")).to_contain_text("放风筝")
    click('[data-panel="idle"]')
    assert not loc("#idle-on").is_checked()
    click("#cast .close")
    # A room may have old, interrupted or partially priced records. Deleting
    # their chat must not turn an uncertain daily budget into fresh credit.
    page.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem('weizuo.conversations'));
        const room = state.items.find(c=>c.id === state.selected).roomId;
        const other = state.items.find(c=>c.roomId === room && c.id !== state.selected);
        const row = {state:'done',role:'小青',time:Date.now(),model:'deepseek-flash'};
        localStorage.setItem('weizuo.usage.'+other.id, JSON.stringify([
          {...row,total:120,cost:12000}, {...row,total:40,time:row.time-45*86400000,cost:4000}, row
        ]));
    }""")
    page.reload()
    expect(loc("#usage-total")).to_contain_text("160 tokens")
    click("#open-usage")
    for interval in ("today","week","month"):
        loc("#usage-scope").select_option(interval)
        expect(loc("#usage-tokens")).to_have_text("120")
    click("#usage-dialog .close")
    click(".conversation:last-child .conversation-remove")
    click("#delete-chat-form .danger")
    expect(loc("#usage-total")).to_contain_text("0 tokens")
    center("idle")
    expect(loc("#idle-spend")).to_contain_text("部分费用待确认")
    click("#cast .close")
    assert page.evaluate("""async () => {
        const {feeling} = await import('./life.js');
        const {inHours} = await import('./initiative.js');
        const room = {omitted:{}, facts:[{scope:'relation',owner:'a',other:'b',time:0,category:'质疑',text:'我不太同意'}]};
        const plan = {start:'21:00',end:'06:00'};
        return feeling(room,'b',0)[0] === '有些低落' && feeling(room,'b',21600000)[0] === '平静'
          && inHours(plan,new Date(2026,0,1,23)) && !inHours(plan,new Date(2026,0,1,9));
    }""")
    assert not errors and not queue, (errors,queue)
    print("Passed live room totals, asymmetric relationships, emotions, life, quotes, likes, auto chat, budget, attachments, AI personas, batch cards and restore.")


if __name__ == "__main__":
    web = Path(__file__).resolve().parents[1] / "web"
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(web)))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as pw:
            chrome = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
            browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
            check(browser, f"http://127.0.0.1:{server.server_port}/")
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
