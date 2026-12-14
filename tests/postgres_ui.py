"""Run only against an empty disposable test database."""
import os
from playwright.sync_api import sync_playwright, expect

if os.environ.get("WEIZUO_TEST_DB") != "disposable":
    raise SystemExit("Run local/test_database.py instead")

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    page = browser.new_page()
    page.on("pageerror", lambda e: print(e.stack))
    page.add_init_script("localStorage.setItem('weizuo.key','test-only-secret')")
    page.goto("http://127.0.0.1:18765/")
    page.click("#open-backup")
    expect(page.locator("#pg-status")).to_contain_text("暂无备份")
    with page.expect_response("**/db/save", timeout=5000) as saved:
        page.click("#pg-save")
    assert saved.value.ok and saved.value.json()["revision"] == 1
    with page.expect_response("**/db/load") as loaded:
        page.click("#pg-load")
    assert "test-only-secret" not in loaded.value.text()
    expect(page.locator("#restore-preview")).to_be_visible()
    data = loaded.value.json()["data"]
    assert page.evaluate("""async data => (await fetch('/db/save', {method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:0,data})})).status""", data) == 409
    with page.expect_response("**/db/save") as saved:
        page.check("#pg-auto")
    assert saved.value.json()["revision"] == 2
    page.click("#confirm-import")
    expect(page.locator("#backup")).not_to_be_visible()
    page.on("dialog",lambda d:d.accept())
    page.click("#open-backup")
    page.uncheck("#pg-auto")
    page.evaluate("""() => {
        localStorage.setItem('weizuo.dm.home.tang',JSON.stringify([{name:'我',text:'synthetic private'}]));
        localStorage.setItem('weizuo.whisper.legacy.tang',JSON.stringify([{name:'我',text:'synthetic whisper'}]));
        localStorage.setItem('weizuo.chat',JSON.stringify(Array.from({length:390},(_,i)=>({name:'我',text:'msg'+i,time:1}))));
    }""")
    with page.expect_navigation(timeout=8000):
        page.click("#store-enter")
    page.click("#open-backup")
    expect(page.locator("#store-mode")).to_contain_text("PostgreSQL")
    data = page.evaluate("""async () => (await fetch('/store/read',{method:'POST',
        headers:{'Content-Type':'application/json'},body:'{}'})).json()""")
    assert len(data["values"]["weizuo.chat"]) == 390
    assert data["values"]["weizuo.dm.home.tang"][0]["text"] == "synthetic private"
    assert "test-only-secret" not in str(data)
    with page.expect_response("**/store/write") as updated:
        page.evaluate("""async () => (await import('./database.js')).store.setItem('weizuo.dm.home.tang',
            JSON.stringify([{name:'我',text:'from first client'}]))""")
    assert updated.value.ok
    other = browser.new_page()
    other.on("dialog",lambda d:d.accept())
    other.goto("http://127.0.0.1:18765/")
    other.click("#open-backup")
    with other.expect_navigation(timeout=8000):
        other.click("#store-enter")
    other.click("#open-backup")
    assert "from first client" in other.evaluate("""async () => (await import('./database.js')).store.getItem('weizuo.dm.home.tang')""")
    with other.expect_response("**/store/write") as updated:
        other.evaluate("""async () => (await import('./database.js')).store.removeItem('weizuo.whisper.legacy.tang')""")
    assert updated.value.ok
    page.bring_to_front()
    if not page.locator("#backup").is_visible():
        page.click("#open-backup")
    with page.expect_navigation(timeout=3500):
        page.click("#store-leave")
    assert "synthetic private" in page.evaluate("localStorage.getItem('weizuo.dm.home.tang')")
    assert page.request.post("http://127.0.0.1:18765/store/read",data={},headers={"Origin":"https://weizuo.example"}).status == 403
    for origin in ("https://weizuo.example","https://xiahezaixiamen.github.io"):
        headers = {"Origin":origin,"X-Weizuo-Pair":"temporary-test-code"}
        resp = page.request.post("http://127.0.0.1:18765/store/read",data={},headers=headers)
        assert resp.ok and resp.headers["access-control-allow-origin"] == origin
        assert "weizuo.whisper.legacy.tang" not in resp.json()["values"]
        assert page.request.post("http://127.0.0.1:18765/store/write",data={"revision":1,"changes":{}},headers=headers).status == 409
    from pathlib import Path
    import mimetypes
    from urllib.parse import urlparse, unquote
    for origin in ("https://weizuo.example","https://xiahezaixiamen.github.io"):
        client = browser.new_page()
        client.context.grant_permissions(["local-network-access"],origin=origin)
        client.set_default_timeout(5500)
        client.on("dialog",lambda d:d.accept())
        client.on("console",lambda m:print(m.text[:200]) if m.type=="error" else None)
        def assets(route):
            path=unquote(urlparse(route.request.url).path).removeprefix("/weizuo").lstrip("/") or "index.html"
            file=Path("web")/path
            if not file.is_file():
                return route.fulfill(status=404)
            route.fulfill(path=file,content_type="text/javascript" if path.endswith(".js") else mimetypes.guess_type(path)[0])
        client.route(origin+"/**",assets)
        client.goto(origin+("/weizuo/" if "github" in origin else "/"))
        client.click("#open-backup")
        client.fill("#store-code","temporary-test-code")
        client.click("#store-test")
        expect(client.locator("#store-status")).to_contain_text("已连接")
        with client.expect_navigation(timeout=6000):
            client.click("#store-enter")
        client.click("#open-backup")
        expect(client.locator("#store-mode")).to_contain_text("PostgreSQL")
        assert "from first client" in client.evaluate("""async () => (await import('./database.js')).store.getItem('weizuo.dm.home.tang')""")
        client.close()
    browser.close()
    print("PostgreSQL save, key exclusion, conflict, auto-save and restore passed.")
