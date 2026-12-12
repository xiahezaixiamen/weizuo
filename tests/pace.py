"""Use an isolated browser, simulated clock and intercepted requests to check spending controls."""
from functools import partial
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect
from group_chat import QuietHandler


def check(browser, url):
    p = browser.new_page(viewport={"width": 1180, "height": 860})
    queue, calls, errors = [], [], []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.add_init_script("""
      const RealDate = Date, timer = setTimeout, repeat = setInterval;
      window.now = new RealDate(2026,11,12,12,0).getTime();
      window.Date = class extends RealDate {
        constructor(...args) { if (args.length) super(...args); else super(window.now); }
        static now(){return window.now;}
      };
      window.setTimeout=(fn,ms,...args)=>timer(fn, Math.min(10,ms),...args);
      window.setInterval=(fn,ms)=>ms===15000?(window.tickIdle=fn):repeat(fn,ms);
      if (!localStorage.getItem('weizuo.roles')) {
        localStorage.setItem('weizuo.key','synthetic');
        localStorage.setItem('weizuo.roles',JSON.stringify(['甲','乙','丙'].map((name,i)=>({
          name,id:'r'+i,title:'好友',tone:'peach',persona:'喜欢听音乐',
          traits:{initiative:i===0?100:5,detail:50,empathy:50,challenge:50}
        }))));
        localStorage.setItem('weizuo.initiative.home',JSON.stringify({
          enabled:true,start:'00:00',end:'00:00',gap:5,budget:0.5
        }));
      }
    """)

    def answer(route):
        calls.append(route.request.post_data_json)
        if not queue:
            errors.append("Unexpected paid request")
            return route.fulfill(status=400, body="unplanned")
        result = json.dumps(queue.pop(0), ensure_ascii=False)
        route.fulfill(json={"choices":[{"message":{"content":result}}],
                            "usage":{"prompt_tokens":900,"completion_tokens":100,"prompt_cache_hit_tokens":0}})

    p.route("https://api.deepseek.com/**", answer)
    p.goto(url)
    loc = p.locator
    click = lambda s: loc(s).click(timeout=4000)

    def idle():
        click("#open-cast")
        click('[data-panel="idle"]')

    def save():
        click("#idle-form .primary")
        click("#cast .close")

    def sent():
        expect(loc("#stop")).to_be_hidden()
        assert not errors and not queue, (errors,queue)

    def tick(minutes, *results, active=False):
        n = len(calls)
        queue.extend(results)
        p.evaluate("minutes=>window.now+=minutes*60000", minutes)
        if active:
            click("#draft")
        p.evaluate("window.tickIdle()")
        sent()
        assert len(calls)==n+len(results)

    def send(msg, *results):
        queue.extend(results)
        loc("#draft").fill(msg)
        click("#send")
        sent()

    def layout(name):
        folder = Path(__file__).resolve().parents[1]/".codex-tasks"
        for width in [320,390,1180]:
            p.set_viewport_size({"width": width,"height":860})
            assert p.evaluate("""() => [...document.querySelectorAll("dialog[open]")].every(d=>d.scrollWidth<=d.clientWidth+1)"""), width
            if folder.is_dir():
                p.screenshot(path=str(folder/f"al-{name}{width}.png"))

    expect(loc(".member")).to_have_count(3)
    idle()
    expect(loc("#idle-social")).not_to_be_checked()
    layout("idle")
    click("#cast .close")
    send("@甲 下次接着聊相机",{"text":"记下了。","replyTo":"我"})
    tick(4.5,active=True)
    tick(1.5)  # an interaction before the gap elapsed cannot trigger a greeting
    tick(2)  # old rooms cannot talk amongst themselves when idle
    tick(1,{"text":"相机挑好了吗？","next":"乙"},active=True)
    assert calls[-1]["max_tokens"]==240 and calls[-1]["thinking"]["type"]=="disabled"
    assert "相机" in calls[-1]["messages"][-1]["content"]
    assert "你的名字是甲" in calls[-1]["messages"][0]["content"]
    tick(6,active=True)  # a second nudge is blocked
    send("今天别再主动叫我")
    expect(loc("#status")).to_contain_text("已暂停")
    idle()
    loc("#idle-social").check()
    loc("#idle-calls").fill("12")
    loc("#idle-tokens").fill("80000")
    loc("#idle-limit").select_option("3")
    save()
    tick(6)
    send("解除免打扰")
    # Simulate a second tab holding the same automatic round lock.
    p.evaluate("""() => new Promise(ready => {
      navigator.locks.request('weizuo.auto.home',()=>new Promise(done=>{
        window.releaseAuto=done;
        ready();
      }));
    })""")
    tick(6)
    p.evaluate("window.releaseAuto()")
    p.evaluate("""() => {
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    tick(10)
    p.evaluate("""() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    loc("#draft").fill("未发送的草稿")
    tick(6)
    loc("#draft").fill("")
    tick(6,{"text":"我去听音乐啦。","next":"乙"},{"text":"好呀。","next":"丙"},{"text":"周末见！","end":True})
    tick(6,{"text":"再说一句","end":True})
    tick(6)  # twice ignored -> double cooldown
    tick(5,{"text":"我刚看到一只猫。","end":True})
    tick(90)  # three rounds without human reply
    idle()
    expect(loc("#idle-state")).to_contain_text("无人回应")
    click("#idle-resume")
    loc("#idle-tokens").fill("6001")
    save()
    tick(6)  # budget does not cover the next request
    idle()
    loc("#idle-tokens").fill("60000")
    loc("#idle-calls").fill("7")
    save()
    tick(6,{"text":"只够发这一句","next":"乙"})
    expect(loc("#status")).to_contain_text("上限")
    tick(6)
    send("@乙 现在聊",{"text":"手动消息仍可发"})
    click("#open-usage")
    loc("#usage-scope").select_option("auto")
    expect(loc("#usage-tokens")).to_have_text("7,000")
    click("#trend summary")
    loc("#trend-period").select_option("30")
    expect(loc("#trend-bars button")).to_have_count(30)
    layout("trend")
    click("#usage-dialog .close")
    click("#members .member:first-child")
    click("#role-routine summary")
    loc("#routine-off").check()
    click("#role-form .primary")
    assert p.evaluate("""async () => {
      const {atmosphere,rhythm}=await import('./rhythm.js');
      const {recall}=await import('./library.js?v=20261212-pace');
      const room={members:['a'],omitted:{},facts:[{scope:'room',text:'我喜欢咖啡'}]};
      return atmosphere([{text:'别吵了',time:Date.now()}])==='紧张'
        && !rhythm({routine:{start:'23:00',end:'08:00'}}).eligible
        && !rhythm(JSON.parse(localStorage.getItem('weizuo.roles'))[0]).eligible
        && !recall(room,{id:'a'},[{id:'a'}],'去打球','legacy',null,()=>[]).length;
    }""")
    # Verify the on-disk prefix and portable binary dedup index across a reload.
    pages = p.evaluate("""async () => {
      const storage=await import('./storage.js');
      const data=Array.from({length:620},(_,i)=>({name:'我',text:'消息'+i,time:Date.now()}));
      const packed=await storage.packHistory(data);
      const index=await storage.packProfile({seen:'00000010000002'.repeat(1600),docs:{}});
      localStorage.setItem('weizuo.chat',JSON.stringify(packed));
      localStorage.setItem('test.index',JSON.stringify(index));
      return packed.pages.length;
    }""")
    assert pages==2
    p.reload()
    expect(loc("#messages article")).to_have_count(620)
    assert p.evaluate("""async () => {
      const storage=await import('./storage.js');
      const index=JSON.parse(localStorage.getItem('test.index'));
      await storage.warmPages({items:[],rooms:[{chatProfiles:{a:index}}]},()=>{});
      const seen=storage.expandProfile(index).seen;
      return seen==='00000010000002'.repeat(1600);
    }""")
    send("@乙 再见",{"text":"再见"})
    p.reload()
    expect(loc("#messages article")).to_have_count(622)
    click("#open-backup")
    with p.expect_download() as out:
        click("#export-room")
    backup=json.loads(out.value.path().read_text(encoding="utf-8"))
    history=backup["rooms"][0]["chats"][0]["messages"]
    assert len(history)==622 and history[0]["text"]=="消息0" and history[-1]["text"]=="再见"
    loc("#file-in").set_input_files(str(out.value.path()))
    click("#confirm-import")
    expect(loc("#room-name")).to_have_text("日常客厅2")
    p.reload()
    expect(loc("#messages article")).to_have_count(622)
    idle()
    expect(loc("#idle-on")).not_to_be_checked()
    expect(loc("#idle-social")).to_be_disabled()
    click("#cast .close")
    tick(90,active=True)
    # Make a single reference unavailable in the imported test copy only.
    p.evaluate("""() => {
      const id=JSON.parse(localStorage.getItem('weizuo.conversations')).selected;
      const key='weizuo.chat.'+id, copy=JSON.parse(localStorage.getItem(key));
      copy.pages[0]='missing';
      localStorage.setItem(key,JSON.stringify(copy));
    }""")
    p.reload()
    expect(loc("#history-recovery")).to_be_visible()
    expect(loc("#history-fragments")).to_contain_text("消息619")
    expect(loc("#draft")).to_be_disabled()
    tick(90)
    click("#new-chat")
    expect(loc("#draft")).to_be_enabled()
    assert not errors,errors
    print("Passed opt-in, real activity, DND, unattended stop, limits, trend, rhythm and IndexedDB history/indices.")


if __name__=="__main__":
    web=Path(__file__).resolve().parents[1]/"web"
    server=ThreadingHTTPServer(("127.0.0.1",0),partial(QuietHandler,directory=str(web)))
    Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as pw:
            chrome=Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
            browser=pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None,headless=True)
            check(browser, f"http://127.0.0.1:{server.server_port}/")
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
