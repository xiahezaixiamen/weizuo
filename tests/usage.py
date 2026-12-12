"""Exercise billing, conversation scope and prompt reductions with no live API calls."""
from functools import partial
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright, expect
from group_chat import QuietHandler


def check(browser, url):
    p = browser.new_page(viewport={"width": 1250, "height": 820})
    errors, replies, requests = [], [], []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.add_init_script("""
        const timer = setTimeout;
        window.setTimeout = (fn, ms, ...args) => timer(fn, window.slow ? ms : Math.min(ms, 10), ...args);
        localStorage.setItem("weizuo.key","test-only-no-network");
    """)

    def mock(route):
        assert route.request.url.endswith("/chat/completions")
        requests.append(route.request.post_data_json)
        assert replies, "Unexpected extra call"
        response = replies.pop(0)
        if response is None:
            return
        decision, usage = response
        route.fulfill(json={"model": "deepseek-flash", "created": 1797040800,
                            "choices": [{"message": {"content": json.dumps(decision, ensure_ascii=False)}}],
                            "usage": usage})

    p.route("https://api.deepseek.com/**", mock)
    p.goto(url)
    loc = p.locator
    click = lambda selector: loc(selector).click(timeout=5000)
    expect(loc("#members button")).to_have_count(6)
    endpoint = "https://api.deepseek.com/chat/completions"
    usage = {"prompt_tokens": 1000, "prompt_cache_hit_tokens": 800, "prompt_cache_miss_tokens": 200,
             "completion_tokens": 100, "completion_tokens_details": {"reasoning_tokens": 60}, "total_tokens": 1100}
    short = {"prompt_tokens": 1000, "prompt_tokens_details": {"cached_tokens": 500}, "completion_tokens": 20}

    def send(text, *responses):
        replies.extend(responses)
        loc("#draft").fill(text)
        with p.expect_request(endpoint, timeout=5000):
            click("#send")
        expect(loc("#stop")).to_be_hidden()
        assert not replies and not errors, (replies, errors)

    def ledger():
        return p.evaluate("JSON.parse(localStorage.getItem('weizuo.usage.legacy'))")

    # Local pricing is independent of the computer's time zone and of later tariff changes.
    assert p.evaluate("""async () => {
        const {bill, peakAt, speechBill, yuan} = await import('./billing.js');
        const t = s => Date.parse(s + '+08:00');
        const monday = t('2026-12-14T09:00');
        const u = {prompt_tokens:1000,prompt_cache_miss_tokens:200,completion_tokens:100};
        const pro = bill(u,'deepseek-v4-pro',monday);
        return peakAt(monday) && !peakAt(t('2026-12-14T12:00')) && peakAt(t('2026-12-14T14:00')) &&
          !peakAt(t('2026-12-14T18:00')) && !peakAt(t('2026-12-12T09:00')) &&
          !peakAt(t('2027-01-01T10:00')) && !peakAt(t('2026-10-01T10:00')) &&
          pro.hit === 800 && pro.cost === 474000 && yuan(pro.cost)==='¥0.00474' &&
          bill(u,'other',monday).cost == null && bill({total_tokens:80},'deepseek-flash',monday).cost == null &&
          bill({prompt_tokens:10,completion_tokens:1},'deepseek-flash',monday).cost === 2800 &&
          speechBill('你好a!').chars===6 && speechBill('你好a!').cost===90000;
    }""")
    long_question = "出门前需要准备哪些东西？" * 80
    send(long_question, ({"text":"先看看天气。"},usage), ({"text":""},short))
    assert len(requests) == 2 and all(r["thinking"]["type"] == "disabled" for r in requests)
    assert all(r["messages"][1]["content"].count(long_question) == 1 for r in requests)
    expect(loc(".message-usage")).to_have_count(0)
    expect(loc(".foot #usage-total")).to_contain_text("本房间 2,120 tokens")
    expect(loc("#usage-now")).to_contain_text("2,120 tokens")
    click("#open-usage")
    expect(loc("#usage-scope")).to_have_value("room")
    expect(loc("#usage-lines")).to_contain_text("1,100 tokens")
    expect(loc("#usage-lines")).to_contain_text("¥0.000616")
    expect(loc("#usage-money")).to_have_text("≈ ¥0.001206")
    expect(loc("#usage-count")).to_contain_text("1 次未接话")
    expect(loc("#usage-prompt")).to_have_text("2,000")
    expect(loc("#usage-reason")).to_have_text("60")
    expect(loc("#usage-hit")).to_have_text("65.0%")
    expect(loc("#usage-output")).to_have_text("120")
    expect(loc(".actor-usage")).to_have_count(2)
    for width in (320, 390, 768, 1250):
        p.set_viewport_size({"width":width,"height":780})
        assert p.evaluate("""() => ['usage-dialog','dock','timeline'].every(id=>{
            const el = document.getElementById(id);return el.scrollWidth<=el.clientWidth+1;
        })"""), width
    click("#usage-dialog .close")
    send("那就这么定了", ({"text":"好呀","end":True},usage))
    assert len(requests) == 3
    expect(loc("#usage-now")).to_contain_text("1,100 tokens")
    expect(loc("#usage-total")).to_contain_text("3,220 tokens")
    send("@阿棠 帮我分析利弊", ({"text":"来分析一下"},None))
    assert requests[-1]["thinking"]["type"] == "enabled"
    expect(loc("#usage-now")).to_contain_text("用量未返回")
    click("#open-usage")
    expect(loc("#usage-tokens")).to_have_text("3,220")
    expect(loc("#usage-warning")).to_contain_text("没有返回用量")
    click("#usage-dialog .close")
    click("#open-log")
    loc("#log-thinking").select_option("off")
    click("#log-dialog .close")
    send("@阿棠 帮我深入分析", ({"text":"可以"},usage))
    assert requests[-1]["thinking"]["type"] == "disabled"
    click("#open-personal")
    note = "普通行程。" * 1150 + "滑雪手套放在蓝色背包里。"
    loc("#personal-notes").fill(note)
    loc("#personal-once").check()
    click("#personal-apply")
    send("@阿棠 @林序 滑雪手套呢", ({"text":"看到啦"},usage), ({"text":"收好了"},short))
    for r in requests[-2:]:
        part = json.loads(r["messages"][1]["content"].splitlines()[0].split("：",1)[1])
        assert "蓝色背包" in part and len(part) <= 2000
    send("@林序 再说说", ({"text":"好的"},usage))
    assert "蓝色背包" not in str(requests[-1])
    click("#open-personal")
    expect(loc("#personal-notes")).to_have_value("")
    loc("#personal-notes").fill("临时摘记")
    loc("#personal-once").check()
    click("#personal-apply")
    send("@阿棠 看一眼", ({"bad":"格式错误"},short))
    send("@阿棠 好了吗", ({"text":"好了"},short))
    assert "临时摘记" in str(requests[-2]) and "临时摘记" not in str(requests[-1])
    click("#open-personal")
    expect(loc("#personal-notes")).to_have_value("临时摘记")
    loc("#personal-once").uncheck()
    loc("#personal-mode").select_option("full")
    loc("#personal-notes").fill(note)
    click("#personal-apply")
    send("@阿棠 摘要", ({"text":"好了"},short))
    assert note in requests[-1]["messages"][1]["content"]
    assert "蓝色背包" not in p.evaluate("JSON.stringify({...localStorage})")
    # A completed API response still counts when the user interrupts during the typing delay.
    p.evaluate("window.slow = true")
    replies.append(({"text":"不该显示"},usage))
    loc("#draft").fill("@阿棠 等一下")
    with p.expect_response(endpoint):
        click("#send")
    expect(loc("#usage-now")).to_contain_text("1,100 tokens")
    click("#stop")
    expect(loc("#stop")).to_be_hidden()
    assert ledger()[-1]["state"] == "cancelled" and ledger()[-1]["total"] == 1100
    expect(loc("#messages")).not_to_contain_text("不该显示")
    send("@阿棠 再试试", ({"bad":"缺少正文"},short))
    assert ledger()[-1]["state"] == "failed" and ledger()[-1]["total"] == 1020
    saved = loc("#usage-total").inner_text()
    p.evaluate("localStorage.removeItem('weizuo.logs')")
    p.reload()
    expect(loc("#usage-total")).to_have_text(saved)
    click("#new-chat")
    expect(loc("#usage-total")).to_have_text(saved)
    send("@阿棠 新会话", ({"text":"你好"},usage))
    click("#open-usage")
    expect(loc("#usage-tokens")).not_to_have_text("1,100")
    loc("#usage-scope").select_option("all")
    expect(loc("#usage-tokens")).to_have_text("1,100")
    click("#usage-dialog .close")
    combined = loc("#usage-total").inner_text()
    assert combined != saved
    click("#conversations .conversation:last-child .conversation-name")
    expect(loc("#usage-total")).to_have_text(combined)
    click("#conversations .conversation:last-child .conversation-remove")
    click("#delete-chat-form .danger")
    expect(loc("#usage-total")).to_contain_text("1,100 tokens")
    assert ledger() is None and not errors, errors
    print("Passed tariffs, cache and reasoning, receipts, silent calls, scoped attachments, cancellation, reload and deletion.")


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
