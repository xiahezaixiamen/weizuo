"""Offline browser regression test. Run with Python Playwright and Chrome or Chromium."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
from threading import Thread

from playwright.sync_api import expect, sync_playwright


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(browser, url):
    page = browser.new_page(viewport={"width": 1100, "height": 790})
    errors, prompts, replies = [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""
        const timer = setTimeout;
        window.setTimeout = (fn, delay, ...args) => timer(fn, window.slow ? delay : Math.min(5, delay), ...args);
        localStorage.setItem('weizuo.key', 'offline-only');
    """)
    endpoint = "https://api.deepseek.com/chat/completions"

    def mock(route):
        system, prompt = (m["content"] for m in route.request.post_data_json["messages"])
        name = re.search(r"名字是(.+?)。", system)[1]
        recent = json.loads(re.search(r"近期公共群聊：(.*)\n", prompt)[1])
        prompts.append((name, recent, system, prompt))
        assert replies, "Unexpected extra model call"
        item = replies.pop(0)
        if item is None:  # Intentionally leave the request in flight.
            return
        content = item if isinstance(item, str) else json.dumps(item, ensure_ascii=False)
        route.fulfill(json={"choices": [{"message": {"content": content}}]})

    def send(text, *responses):
        replies.extend(responses)
        page.locator("#draft").fill(text)
        with page.expect_request(endpoint):
            page.locator("#send").click()

    def done():
        expect(page.locator("#stop")).to_be_hidden()
        assert not replies, replies
        assert not errors, errors

    def log():
        return page.evaluate("JSON.parse(localStorage.getItem('weizuo.logs'))")

    page.route("https://api.deepseek.com/**", mock)
    page.goto(url)
    page.get_by_role("button", name="一起想点子").click()
    assert page.evaluate("document.querySelector('#draft').value.includes('周末')")
    assert not prompts
    page.locator("#draft").fill("")
    page.locator("#at").click()
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Enter")
    expect(page.locator("#draft")).to_have_value("@林序 ")
    assert page.evaluate("document.activeElement.id === 'draft'")
    send("周末去哪？我喜欢露营，也喜欢桌游",
         {"text": "去露营吧", "next": "林序", "remember": "我喜欢露营"},
         {"text": "阿棠，万一下雨呢？", "replyTo": "阿棠", "next": "小雨", "remember": "不在原话里"},
         {"text": "找个室内的？", "replyTo": "林序", "next": "阿棠"},
         {"text": "那就玩桌游。", "replyTo": "小雨", "next": "", "remember": "也喜欢桌游"})
    done()
    assert [p[0] for p in prompts] == ["阿棠", "林序", "小雨", "阿棠"]
    assert [len(p[1]) for p in prompts] == [1, 2, 3, 4]
    assert prompts[3][1][-1]["text"] == "找个室内的？"
    assert "我喜欢露营" in prompts[3][2] and "我喜欢露营" not in prompts[1][2]
    expect(page.locator(".reply-tag")).to_have_count(3)
    page.get_by_role("button", name="回复 阿棠", exact=True).click()
    assert page.evaluate("document.activeElement.querySelector('.bubble').textContent === '去露营吧'")
    expect(page.locator("#messages")).not_to_contain_text("remember")
    assert page.evaluate("JSON.parse(localStorage.getItem('weizuo.notebooks.legacy'))") == {
        "tang": {"enabled": True, "text": "我喜欢露营\n也喜欢桌游"}}

    send("好，那桌游吧", {"text": "好呀"}, {"text": ""})
    done()
    expect(page.locator("#messages article")).to_have_count(7)
    assert [c["status"] for c in log()[-1]["calls"]] == ["done", "silent"]
    assert prompts[4][1][-2]["text"] == "那就玩桌游。"
    send("@林序 @小雨 各说一句", {"text": "一", "next": "周野"}, {"text": "二"})
    done()
    assert [p[0] for p in prompts[-2:]] == ["林序", "小雨"]
    assert prompts[-1][1][-1]["text"] == "一"
    send("讨论一下", "补充一", "补充二", "补充三")
    done()
    assert len(log()[-1]["calls"]) == 3
    send("聊个没完", *[{"text": str(i), "next": name} for i, name in enumerate(
        ["林序", "小雨", "江见", "周野", "一禾"])])
    done()
    assert len(log()[-1]["calls"]) == 5

    send("阿棠，先听我说", {"text": "已经发出", "next": "林序"}, None)
    expect(page.locator("#messages")).to_contain_text("已经发出")
    expect(page.locator("#send")).to_have_text("插话")
    send("@阿棠 改主意了", {"text": "收到新主意"})
    done()
    assert [m["text"] for m in prompts[-1][1][-2:]] == ["已经发出", "@阿棠 改主意了"]
    assert log()[-2]["calls"][-1]["status"] == "cancelled"
    page.evaluate("window.slow = true")
    with page.expect_response(endpoint):
        send("@阿棠 先等等", {"text": "过时的回答", "remember": "先等等"})
    page.evaluate("window.slow = false")
    send("@阿棠 我补充一句", {"text": "按补充内容回答"})
    done()
    expect(page.locator("#messages")).not_to_contain_text("过时的回答")
    assert "先等等" not in prompts[-1][2]

    # Restore the same chat with many messages, making the first turn older than the window.
    page.evaluate("""() => {
        const chat = JSON.parse(localStorage.getItem('weizuo.chat'));
        chat.push({name:'我', text:'甲'.repeat(300) + '周末去松林营地' + '乙'.repeat(300), time: Date.now()});
        for (let i=0; i<48; i++) chat.push({name:'我', text:'闲聊'+i, time: Date.now()});
        localStorage.setItem('weizuo.chat', JSON.stringify(chat));
    }""")
    page.reload()
    send("@阿棠 还记得周末吗", "记得")
    done()
    _, recent, system, prompt = prompts[-1]
    assert len(recent) == 24 and "我喜欢露营" not in str(recent)
    assert "我喜欢露营" in system and "周末去哪" in prompt and "较早群聊摘要" in prompt
    assert "周末去松林营地" in prompt and "乙" * 160 not in prompt
    page.locator("#members button").filter(has_text="阿棠").click()
    expect(page.locator("#auto-notes")).to_have_value("我喜欢露营\n也喜欢桌游")
    page.locator("#auto-notes").fill("")
    page.locator("#auto-remember").uncheck()
    page.get_by_role("button", name="保存角色").click()
    send("@阿棠 我喜欢散步", {"text": "走", "remember": "我喜欢散步"})
    done()
    assert "我喜欢露营" not in prompts[-1][2]
    assert page.evaluate("JSON.parse(localStorage.getItem('weizuo.notebooks.legacy')).tang") == {
        "enabled": False, "text": ""}

    # Interject in continuous discussion, preserving the original order, topic and budget.
    page.locator("#continuous").click()
    page.locator("#continuous-topic").fill("去哪玩")
    for name in ("阿棠", "林序"):
        page.get_by_role("checkbox", name=name, exact=True).check()
    replies.extend(["开场", None])
    page.get_by_role("button", name="开始讨论").click()
    expect(page.locator("#status")).to_contain_text("林序 正在输入")
    send("只考虑室内", "接住插话", "三", "四", "五", "六")
    done()
    assert [p[0] for p in prompts[-5:]] == ["林序", "阿棠", "林序", "阿棠", "林序"]
    assert "只考虑室内" in prompts[-5][1][-1]["text"]
    assert '"topic":"去哪玩"' in prompts[-1][3] and '"text":"开场"' in prompts[-1][3]
    expect(page.locator("#status")).to_contain_text("共 6 条发言")

    page.locator("#continuous").click()
    page.locator("#continuous-topic").fill("换个题目")
    for name in ("阿棠", "林序"):
        page.get_by_role("checkbox", name=name, exact=True).check()
    replies.append(None)
    with page.expect_request(endpoint):
        page.get_by_role("button", name="开始讨论").click()
    send("＠小雨你来讲讲", {"text": "只点了我"})
    done()
    assert prompts[-1][0] == "小雨" and "已发出的开场立场" not in prompts[-1][3]
    send("@小雨 格式出错", '{"text": "残缺的回复')
    done()
    expect(page.locator("#status")).to_contain_text("回复格式不完整")
    expect(page.locator("#messages")).not_to_contain_text("残缺的回复")
    send("@林序 快速插话一", None)
    send("@周野 快速插话二", None)
    send("@小雨 快速插话三", {"text": "收到三条"})
    done()
    assert [m["text"] for m in prompts[-1][1][-3:]] == [
        "@林序 快速插话一", "@周野 快速插话二", "@小雨 快速插话三"]
    assert [r["calls"][0]["status"] for r in log()[-3:]] == ["cancelled", "cancelled", "done"]

    page.locator("#new-chat").click()
    # Renaming an inactive chat must preserve the selected conversation and draft.
    page.locator("#draft").fill("还没发出的消息")
    page.locator(".conversation-rename").last.click()
    title = page.locator("#chat-name")
    title.fill("  周末去哪  ")
    title.press("Enter")
    expect(page.locator(".conversation-name").last).to_have_text("周末去哪")
    expect(page.locator("#conversation-title")).to_have_text("新会话")
    expect(page.locator("#draft")).to_have_value("还没发出的消息")
    page.locator(".conversation-rename").first.click()
    title.fill("   ")
    title.press("Enter")
    expect(page.locator("#rename-chat-error")).to_be_visible()
    title.fill("画画计划")
    page.locator("#rename-chat-form .primary").click()
    page.reload()
    expect(page.locator("#conversation-title")).to_have_text("画画计划")
    send("@林序 我爱画画", {"text": "好", "remember": "我爱画画"})
    done()
    expect(page.locator(".conversation-name").first).to_have_text("画画计划")
    assert "露营" not in prompts[-1][3]
    key = page.evaluate("'weizuo.notebooks.' + JSON.parse(localStorage.getItem('weizuo.conversations')).selected")
    assert page.evaluate("k => localStorage.getItem(k)", key)
    page.get_by_role("button", name="删除会话 画画计划", exact=True).click()
    page.get_by_role("button", name="删除会话", exact=True).click()
    assert page.evaluate("k => localStorage.getItem(k)", key) is None
    page.set_viewport_size({"width": 360, "height": 740})
    page.locator("#menu").click()
    assert page.evaluate("document.activeElement.id === 'close-side' && document.querySelector('main').inert")
    page.locator(".conversation-rename").click()
    expect(title).to_have_value("周末去哪")
    title.fill("先不改")
    page.keyboard.press("Escape")
    expect(page.locator(".conversation-name")).to_have_text("周末去哪")
    expect(page.locator("#conversation-title")).to_have_text("周末去哪")
    page.keyboard.press("Escape")
    assert page.evaluate("document.activeElement.id === 'menu' && !document.querySelector('main').inert")
    page.evaluate("window.slow = true")
    send("@阿棠 看旧消息", "继续看吧")
    page.evaluate("document.querySelector('#timeline').scrollTop = 0")
    done()
    expect(page.locator("#latest")).to_have_text("1 条新消息")
    assert page.evaluate("document.querySelector('#timeline').scrollTop === 0")
    page.locator("#latest").click()
    expect(page.locator("#latest")).to_be_hidden()
    send("@阿棠 暂停", None)
    for width in (320, 360, 390, 620, 768, 861, 1100, 1440):
        page.set_viewport_size({"width": width, "height": 740})
        assert page.evaluate("""() => {
            const tools = document.querySelector('.tools');
            return document.documentElement.scrollWidth === innerWidth && tools.scrollWidth <= tools.clientWidth;
        }"""), width
    page.locator("#stop").click()
    done()
    print("Passed group turns, silence, limits, interruptions, history, notes, isolation and mobile controls.")


if __name__ == "__main__":
    web = Path(__file__).resolve().parents[1] / "web"
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(web)))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as playwright:
            chrome = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
            browser = playwright.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
            check(browser, f"http://127.0.0.1:{server.server_port}/")
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
