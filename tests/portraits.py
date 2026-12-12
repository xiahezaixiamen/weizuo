"""Check button geometry and role portraits without real accounts, photos or API calls."""
from base64 import b64decode
from functools import partial
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright, expect
from group_chat import QuietHandler


def check(browser, url):
    p = browser.new_page(viewport={"width": 1220, "height": 800})
    errors, calls = [], []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.add_init_script("""
        const timer = setTimeout;
        window.setTimeout = (fn, ms, ...args) => timer(fn, Math.min(ms, 10), ...args);
        localStorage.setItem("weizuo.key","test-only");
    """)

    def mock(route):
        calls.append(route.request.post_data)
        route.fulfill(json={"choices": [{"message": {"content": '{"text":"收到","end":true}'}}],
                            "usage": {"prompt_tokens": 700, "completion_tokens": 20}})

    p.route("https://api.deepseek.com/**", mock)
    p.goto(url)
    loc = p.locator
    click = lambda selector: loc(selector).click(timeout=4000)
    expect(loc("#members button")).to_have_count(6)

    def layout(widths=(320, 375, 768, 1220)):
        for width in widths:
            p.set_viewport_size({"width": width, "height": 800})
            problems = p.evaluate("""() => {
                const problems = [];
                const visible = s => [...document.querySelectorAll(s)].filter(el => el.getClientRects().length);
                for (const el of visible('dialog[open], .dialog-actions, .top, .tools, .starters, .portrait-editor, #portrait-options, .segments, .archive-tools, #voice-bar, .meter-line, .memory-tools')) {
                  if (el.scrollWidth > el.clientWidth + 1) problems.push([el.id || el.className, 'overflow']);
                }
                for (const row of visible('.starters, .dialog-actions, .top-actions, .tools, .segments, #portrait-options, .archive-tools')) {
                  const buttons = [...row.querySelectorAll(':scope > button')].filter(b => b.getClientRects().length);
                  const rects = buttons.map(b => b.getBoundingClientRect());
                  const r = row.getBoundingClientRect();
                  if (!rects.length) continue;
                  if (Math.abs((rects[0].left + rects.at(-1).right - r.left - r.right) / 2) > 1)
                    problems.push([row.className, 'off center']);
                  if (rects.some(b => Math.abs(b.top + b.height/2 - rects[0].top - rects[0].height/2) > 1))
                    problems.push([row.className, 'uneven']);
                  if (row.matches('.starters, .dialog-actions, #portrait-options') &&
                      rects.some(b => Math.abs(b.width - rects[0].width) > 1))
                    problems.push([row.className, 'unequal widths']);
                }
                for (const b of visible('button')) {
                  if (b.matches('.member, .conversation-name, #open-rooms, #mentions button, .room-row button:first-child, #network button')) continue;
                  const box = b.getBoundingClientRect();
                  const parts = [];
                  for (const child of b.childNodes) {
                    if (child.nodeType === Node.TEXT_NODE && child.textContent.trim() && parseFloat(getComputedStyle(b).fontSize)) {
                      const range = document.createRange();
                      range.selectNodeContents(child);
                      parts.push(range.getBoundingClientRect());
                    } else if (child.nodeType === Node.ELEMENT_NODE && child.getBoundingClientRect().width > 1) {
                      parts.push(child.getBoundingClientRect());
                    }
                  }
                  if (!parts.length) continue;
                  const left = Math.min(...parts.map(r => r.left)), right = Math.max(...parts.map(r => r.right));
                  const top = Math.min(...parts.map(r => r.top)), bottom = Math.max(...parts.map(r => r.bottom));
                  if (Math.abs((left + right - box.left - box.right) / 2) > 1.5 ||
                      Math.abs((top + bottom - box.top - box.bottom) / 2) > 2)
                    problems.push([b.id || b.className || b.textContent, 'content off center']);
                }
                const meter = document.querySelector('#status:empty + #open-usage');
                if (meter && Math.abs(meter.getBoundingClientRect().left + meter.offsetWidth / 2 -
                    (document.querySelector('main').getBoundingClientRect().left + innerWidth) / 2) > 1)
                    problems.push(['meter', 'off center']);
                return problems;
            }""")
            assert not problems, (width, problems)

    def close():
        p.keyboard.press("Escape")

    layout((320, 351, 365, 366, 375, 390, 412, 510, 620, 621, 700, 768, 861, 961, 1031, 1151, 1440))
    for key in ("#settings", "#voice", "#open-personal", "#open-usage", "#open-log", "#continuous",
                "#open-backup", "#open-library", "#open-rooms", ".conversation-rename", ".conversation-remove"):
        click(key)
        layout()
        if key == "#open-rooms":
            click("#create-room")
            layout()
            close()
        if key == "#open-library":
            click('[data-scope="user"]')
            layout()
            click("#new-fact")
            layout()
            close()
        close()

    click("#voice")
    click("#join-voice")
    layout()
    click("#hangup")
    click("#at")
    layout()
    close()

    # Use each member's own profile, including the create form, with no writes on cancel.
    for i in range(6):
        loc(".member").nth(i).click()
        expect(loc("#portrait-options button[aria-pressed=true]")).to_have_count(1)
        loc("#portrait-options button").nth((i+1) % 6).click()
        expect(loc("#portrait-options button").nth((i+1) % 6)).to_have_attribute("aria-pressed", "true")
        close()
    click("#add-role")
    expect(loc("#profile-avatar svg")).to_be_visible()
    layout()
    close()

    # A wide, synthetic PNG makes it possible to verify drag bounds and zoom.
    data = p.evaluate("""() => {
      const c = document.createElement('canvas'); c.width = 480; c.height = 240;
      const g = c.getContext('2d');
      ['#175491','#5cc594','#ff9933','#d6739b'].forEach((color,i) => {
        g.fillStyle=color; g.fillRect(i*120,0,120,240);
      });
      return c.toDataURL().split(',')[1];
    }""")
    sample = {"name": "stripes.png", "mimeType": "image/png", "buffer": b64decode(data)}
    click(".member:first-child")
    loc("#portrait-file").set_input_files({**sample, "buffer": b"invalid"})
    expect(loc("#portrait-error")).to_contain_text("无法读取")
    with p.expect_file_chooser() as chooser:
        click("#pick-portrait")
    chooser.value.set_files(sample)
    expect(loc("#crop-dialog")).to_be_visible()
    layout()
    crop = loc("#crop-preview")
    initial = crop.evaluate("c => c.toDataURL()")
    box = crop.bounding_box()
    x, y = box["x"] + box["width"]/2, box["y"] + box["height"]/2
    p.mouse.move(x, y)
    p.mouse.down()
    p.mouse.move(x+65, y)
    p.mouse.up()
    assert crop.evaluate("c => c.toDataURL()") != initial
    click("#crop-reset")
    assert crop.evaluate("c => c.toDataURL()") == initial
    loc("#crop-zoom").press("End")
    crop.press("ArrowRight")
    assert crop.evaluate("c => c.toDataURL()") != initial
    close()
    expect(loc("#profile-avatar img")).to_have_count(0)
    loc("#portrait-file").set_input_files(sample)
    click("#crop-apply")
    expect(loc("#profile-avatar img")).to_be_visible()
    photo = loc("#profile-avatar img").get_attribute("src")
    assert photo.startswith("data:image/jpeg;base64,") and len(photo) < 80000
    assert loc("#profile-avatar img").evaluate("img => img.naturalWidth === 192 && img.naturalHeight === 192")
    layout((320, 366, 390, 510, 511, 1220))
    click("#role-form .primary")
    expect(loc(".member:first-child img")).to_have_attribute("src", photo)
    expect(loc(".member img")).to_have_count(1)
    p.reload()
    expect(loc(".member:first-child img")).to_have_attribute("src", photo)

    click("#at")
    expect(loc("#mentions button:first-child img")).to_have_attribute("src", photo)
    click("#mentions button:first-child")
    loc("#draft").fill("@阿棠 测试头像")
    click("#send")
    expect(loc(".message .portrait-link img")).to_have_attribute("src", photo)
    expect(loc(".message-usage")).to_have_count(0)
    expect(loc(".foot #open-usage")).to_be_visible()
    assert len(calls) == 1 and "data:image" not in calls[0]
    assert not p.evaluate("""Object.keys(localStorage).some(k =>
        k !== 'weizuo.roles' && localStorage.getItem(k).includes('data:image/'))""")
    layout()
    click("#open-usage")
    expect(loc(".actor-usage img")).to_have_attribute("src", photo)
    layout()
    close()
    click("#open-library")
    click('[data-scope="relation"]')
    expect(loc("#network img")).to_have_attribute("src", photo)
    layout()
    close()
    click("#continuous")
    expect(loc("#continuous-members img")).to_have_attribute("src", photo)
    close()
    click(".message .portrait-link")
    with p.expect_download() as download:
        click("#export-card")
    card = json.loads(download.value.path().read_text(encoding="utf-8"))
    assert card["roles"][0]["photo"] == photo
    click("#remove-portrait")
    close()
    expect(loc(".message .portrait-link img")).to_have_attribute("src", photo)
    click(".message .portrait-link")
    click("#remove-portrait")
    click("#portrait-options button:nth-child(4)")
    click("#role-form .primary")
    expect(loc(".message .blue svg")).to_be_visible()
    expect(loc(".member img")).to_have_count(0)
    click("#open-backup")
    loc("#file-in").set_input_files(str(download.value.path()))
    click("#confirm-import")
    expect(loc(".member:last-child img")).to_have_attribute("src", photo)
    expect(loc(".member:first-child .blue")).to_be_visible()
    click(".conversation-rename")
    loc("#chat-name").fill("头像测试")
    click("#rename-chat-form .primary")
    click("#open-backup")
    with p.expect_download() as backup:
        click("#export-room")
    data = json.loads(backup.value.path().read_text(encoding="utf-8"))
    assert data["roles"][-1]["photo"] == photo
    assert "data:image" not in json.dumps(data["rooms"])
    loc("#file-in").set_input_files(str(backup.value.path()))
    click("#confirm-import")
    expect(loc("#room-name")).to_have_text("日常客厅2")
    expect(loc("#conversation-title")).to_have_text("头像测试")
    expect(loc(".message .bubble").last).to_have_text("收到")
    expect(loc(".member:last-child img")).to_have_attribute("src", photo)
    click("#add-role")
    loc("#role-name").fill("新成员")
    loc("#role-title").fill("测试")
    loc("#persona").fill("一位新朋友")
    loc("#portrait-file").set_input_files(sample)
    click("#crop-apply")
    click("#role-form .primary")
    expect(loc(".member img")).to_have_count(2)
    click(".member:last-child")
    click("#remove-portrait")
    click("#role-form .primary")
    expect(loc(".member img")).to_have_count(1)
    assert not errors, errors
    print("Passed responsive alignment, upload, drag, zoom, cancel, persistence, chat, privacy, presets, card and room import.")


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
