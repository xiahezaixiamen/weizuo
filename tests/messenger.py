"""Offline messenger navigation and layout regression test. Run with Python Playwright and Chrome or Chromium."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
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
    def mock(route):
        route.fulfill(json={"choices":[{"message":{"content":"在湖边集合。"}}]})
    page.route("https://api.deepseek.com/**",mock)
    page.goto(url)
    page.set_default_timeout(4000)
    loc, click = page.locator, page.click
    def close():
        page.keyboard.press('Escape')

    expect(loc('#room-info')).to_be_enabled()
    page.fill('#draft','你好，围坐')
    loc('#draft').evaluate('e=>e.setSelectionRange(2,3)')
    click('#emoji')
    loc('#emoji-list button').first.click()
    expect(loc('#draft')).to_have_value('你好😊围坐')
    click('#attach')
    expect(loc('#personal-dialog')).to_be_visible()
    close()
    page.fill('#draft','@阿棠 周末要不要一起去公园散步然后再去喝咖啡？')
    click('#send')
    expect(loc('.snippet')).to_contain_text('在湖边集合')
    expect(loc('.chat-line time')).not_to_be_empty()
    expect(loc('#stop')).to_be_hidden()
    click('#new-chat')
    page.fill('#list-filter','湖边')
    expect(loc('.conversation:visible')).to_have_count(1)
    loc('#list-filter').press('Enter')
    expect(loc('#messages')).to_contain_text('在湖边集合')
    expect(loc('#list-filter')).to_have_value('')
    assert loc('.conversation').evaluate_all('(rows)=>rows.every(r=>r.scrollWidth<=r.clientWidth+1)')
    click('#room-info')
    expect(loc('#member-grid button')).to_have_count(9)
    page.fill('#member-filter','阿棠')
    expect(loc('#member-grid button')).to_have_count(1)
    click('#member-grid button')
    expect(loc('#directory h2')).to_have_text('阿棠')
    page.fill('#list-filter','观察者')
    loc('#list-filter').press('Enter')
    expect(loc('#directory h2')).to_have_text('一禾')
    loc('.contact-actions button').first.click()
    expect(loc('#aside-title')).to_contain_text('私聊 · 一禾')
    draft = loc('#aside-text')
    expect(draft).to_be_focused()
    expect(loc('#aside-send')).to_be_disabled()
    loc('.dm-starters button').first.click()
    expect(draft).to_have_value('最近怎么样？')
    click('#aside-emoji')
    loc('#aside-emoji-list button').first.click()
    expect(draft).to_have_value('最近怎么样？😊')
    draft.fill('只在私聊可见')
    for flags in ({'isComposing':True},{'keyCode':229},{'repeat':True}):
        draft.dispatch_event('keydown',{'key':'Enter','bubbles':True,**flags})
    expect(loc('#aside-history article')).to_have_count(0)
    draft.press('Shift+Enter')
    page.keyboard.insert_text('第二行')
    expect(draft).to_have_value('只在私聊可见\n第二行')
    draft.press('Enter')
    expect(loc('#aside-history .incoming')).to_contain_text('在湖边集合')
    expect(loc('#aside-history .outgoing .bubble')).to_have_text('只在私聊可见\n第二行')
    expect(loc('#aside-history .avatar')).to_have_count(2)
    expect(draft).to_be_focused()
    expect(draft).to_have_value('')
    click('#aside-info')
    expect(loc('#aside-details')).to_be_visible()
    for width in (320,375,620,861,1100):
        page.set_viewport_size({'width':width,'height':700})
        assert loc('#aside-chat').evaluate('e=>e.scrollWidth<=e.clientWidth+1 && e.scrollHeight<=e.clientHeight+1'),width
    close()
    expect(loc('#aside-details')).to_be_hidden()
    expect(draft).to_be_focused()
    close()
    loc('.contact-actions button').last.click()
    expect(loc('#role-name')).to_have_value('一禾')
    close()
    click('#back-chat')
    expect(loc('#messages')).not_to_contain_text('只在私聊可见')
    click('#room-info')
    click('#info-rename')
    page.fill('#chat-name','湖边散步')
    loc('#chat-name').press('Enter')
    expect(loc('#conversation-title')).to_have_text('湖边散步')
    click('#room-info')
    click('[data-open="find-messages"]')
    expect(loc('#circle-title')).to_have_text('搜索房间消息')
    close()
    click('#settings')
    for target, dialog in [('voice','voice-dialog'), ('open-usage','usage-dialog'),
                           ('appointments','circle-dialog'), ('open-personal','personal-dialog')]:
        click('.preferences [data-open="'+target+'"]')
        expect(loc('#'+dialog)).to_be_visible()
        close()
        expect(loc('#settings-dialog')).to_be_visible()
    close()

    for width in (320,360,375,390,620,768,861,1120):
        page.set_viewport_size({'width':width,'height':690})
        assert loc('.tools').evaluate('e=>e.scrollWidth<=e.clientWidth'),width
        click('#room-info')
        assert loc('#inspector').evaluate('e=>e.scrollWidth<=e.clientWidth+1'),width
        close()
    page.set_viewport_size({'width':320,'height':700})
    click('#menu')
    click('#show-people')
    page.fill('#list-filter','找不到此人')
    expect(loc('#no-results')).to_be_visible()
    close()
    expect(loc('#side')).to_be_visible()
    loc('#members button').first.click()
    expect(loc('#side')).to_be_hidden()
    expect(loc('#directory h2')).to_have_text('阿棠')
    click('#back-chat')
    expect(loc('#conversation-title')).to_have_text('湖边散步')
    assert not errors, errors
    print("Passed searchable chats, emoji, attachments, contacts, private chat, drawer, preferences and mobile navigation.")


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
