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
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""
        const timer = setTimeout;
        window.setTimeout = (fn, delay, ...args) => timer(fn, window.slow ? delay : Math.min(5, delay), ...args);
        localStorage.setItem('weizuo.key', 'offline-only');
    """)
    endpoint = "https://api.deepseek.com/chat/completions"

    calls, held, queue = [], [], []

    def respond(route, value):
        if value == 'fail':
            route.fulfill(status=503, json={})
        else:
            text = value if isinstance(value,str) else json.dumps(value,ensure_ascii=False)
            route.fulfill(json={"choices":[{"message":{"content":text}}],"usage":{"prompt_tokens":20,"completion_tokens":10}})

    def mock(route):
        calls.append(route.request.post_data_json)
        if not queue:
            errors.append('unexpected request')
            return route.abort()
        item = queue.pop(0)
        if item is None:
            held.append(route)
        else:
            respond(route,item)
    page.route("https://api.deepseek.com/**", mock)
    page.goto(url)
    def click(id):
        page.locator('#' + id).click()
    def ask(text, *responses):
        queue.extend(responses)
        page.locator('#draft').fill(text)
        click('send')
    def done():
        expect(page.locator('#stop')).to_be_hidden(timeout=10000)
        assert not errors and not queue, (errors,queue)
    def prompt(i):
        return json.dumps(calls[i]['messages'],ensure_ascii=False)

    click('table')
    click('independent')
    ask('@林序 @阿棠 你们怎么想',None,None)
    expect(page.locator('#status')).to_contain_text('阿棠、林序')
    for _ in range(80):
        if len(held)==2: break
        page.wait_for_timeout(25)
    assert len(held)==2
    respond(held.pop(), '答案乙')
    expect(page.locator('#messages')).to_contain_text('答案乙')
    respond(held.pop(), 'fail')
    done()
    page.locator('#retries button').wait_for()
    queue.append('答案甲')
    page.locator('#retries button').click()
    done()
    assert '答案乙' not in prompt(-1)
    expect(page.locator('#messages .mine')).to_have_count(1)
    ask('@阿棠 给个建议','去杭州')
    done()
    ask('房租是不是有点贵？','还好')
    done()
    assert '名字是阿棠' in prompt(-1)
    ask('@林序 @阿棠 继续','fail','继续聊')
    done()
    expect(page.locator('#messages')).to_contain_text('继续聊')
    click('contacts')
    page.locator('.contact').first.get_by_text('私聊', exact=True).click()
    queue.append('仅在这里回答')
    page.locator('#aside-text').fill('私人暗号582')
    click('aside-send')
    expect(page.locator('#aside-history')).to_contain_text('仅在这里回答')
    assert '去杭州' not in prompt(-1)
    page.locator('#aside-chat .close').click()
    page.locator('.whisper').first.click()
    queue.append('收到悄悄话')
    page.locator('#aside-text').fill('小窗暗号768')
    page.locator('#aside-text').press('Enter')
    expect(page.locator('#aside-history')).to_contain_text('收到悄悄话')
    assert '继续聊' in prompt(-1) and '私人暗号582' not in prompt(-1)
    page.locator('#aside-chat .close').click()
    click('table')
    page.locator('#chair').select_option(label='林序')
    click('hosted')
    ask('@阿棠 @林序 聊创业','开场','建议','共识')
    done()
    assert '名字是林序' in prompt(-3) and '建议' in prompt(-1)
    assert '暗号' not in prompt(-1)
    assert '暗号' not in page.evaluate("JSON.stringify(Object.entries(localStorage).filter(([k])=>!/weizuo\\.(dm|whisper)\\./.test(k)))")
    page.locator('#draft').fill('保留我的草稿')
    click('table')
    queue.append('最终总结')
    click('wrap')
    done()
    expect(page.locator('#draft')).to_have_value('保留我的草稿')
    page.reload()
    click('contacts')
    page.locator('.contact').first.get_by_text('私聊', exact=True).click()
    expect(page.locator('#aside-history')).to_contain_text('私人暗号582')
    page.locator('#aside-chat .close').click()
    click('settings')
    page.locator('#settings-form summary').click()
    page.locator('#role-models select').first.select_option('deepseek-v4-pro')
    page.locator('#settings-form [type=submit]').click()
    click('table')
    click('independent')
    ask('@阿棠 @林序 测试不同模型','第一','第二')
    done()
    assert {r['model'] for r in calls[-2:]} == {'deepseek-flash','deepseek-v4-pro'}
    def activity(kind):
        click('table')
        click(kind)
        page.locator('#session-topic').fill('选择城市')
        checks=page.locator('#session-members input[type=checkbox]')
        for i in range(2, checks.count()):
            checks.nth(i).uncheck()
        page.locator('#session-members input[type=text]').first.fill('私人线索031')
    activity('poll')
    queue.extend(['1','2'])
    click('session-start')
    expect(page.locator('#session-results')).to_contain_text('有效 2/2')
    assert sum('私人线索031' in prompt(i) for i in [-2,-1]) == 1
    queue.extend(['正方观点','反方观点','1','1'])
    click('recount')
    expect(page.locator('#session-results')).to_contain_text('辩论后')
    assert '反方观点' in prompt(-1)
    click('session-share')
    expect(page.locator('#messages')).to_contain_text('支持　2 票')
    activity('breakout')
    queue.extend(['组内想法','组内补充','小组结论'])
    click('session-start')
    expect(page.locator('#session-report')).to_be_visible()
    assert '私人线索031' not in prompt(-2) and '组内想法' in prompt(-2)
    expect(page.locator('#messages')).not_to_contain_text('组内想法')
    page.locator('#session-report').fill('核对过的结论')
    click('session-share')
    ask('@林序 回顾','回顾完毕')
    done()
    assert '核对过的结论' in prompt(-1)
    assert all(text not in prompt(-1) for text in ['组内想法','反方观点','私人线索031','私人暗号582'])
    click('continuous')
    page.locator('#continuous-topic').fill('今天去哪')
    for name in ('阿棠','林序','一禾'):
        page.get_by_role('checkbox',name=name,exact=True).check()
    queue.extend(['fail']+['继续发言']*6)
    page.locator('#continuous-form [type=submit]').click()
    done()
    assert all('名字是阿棠' not in prompt(i) for i in range(-6,0))
    expect(page.locator('#retries')).to_contain_text('阿棠')
    click('table')
    click('independent')
    ask('@阿棠 @林序 中止并行',None,None)
    for _ in range(80):
        if len(held)==2: break
        page.wait_for_timeout(25)
    assert len(held)==2
    click('stop')
    done()
    expect(page.locator('#retries button')).to_have_count(0)
    page.set_viewport_size({'width':360,'height':740})
    activity('poll')
    assert page.locator('#session').evaluate('e=>e.scrollWidth<=e.clientWidth')
    page.keyboard.press('Escape')
    assert page.evaluate('document.body.scrollWidth<=innerWidth')
    assert not errors, errors
    print("Passed parallel chat, retry, privacy, host, models, ballots, breakout, clues and stop.")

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
