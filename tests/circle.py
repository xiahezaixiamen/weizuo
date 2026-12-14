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
    expect(page.locator("#table")).to_be_enabled()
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

    loc=page.locator
    def choose(action):
        click('table')
        click(action)
    def press(name):
        page.get_by_role('button',name=name,exact=True).last.click()
    ask('@阿棠 聊聊暗号903',{'text':'北山903\n\n出发吧','remember':'暗号903'})
    done()
    expect(loc('#messages .bubble')).to_have_count(3)
    assert len(calls)==1
    loc('.more-action').nth(1).click()
    press('引用追问')
    ask('具体呢','去北山')
    done()
    assert '用户引用的原话' in prompt(-1) and '名字是阿棠' in prompt(-1)
    choose('topic-open')
    press('开始新话题')
    ask('@阿棠 还记得什么','换个话题')
    done()
    assert '903' not in prompt(-1)
    expect(loc('.topic-start')).to_have_count(1)
    choose('find-messages')
    loc('#circle-content [type=search]').fill('北山903')
    expect(loc('.circle-results')).to_contain_text('北山903')
    press('定位原话')
    choose('hosted')
    ask('@阿棠 @林序 周末去哪',{'text':'预算多少？','waitForHuman':True})
    done()
    expect(loc('#meeting-bar')).to_contain_text('等你补充')
    page.reload()
    expect(loc('#meeting-bar')).to_be_visible()
    ask('500以内','推荐公园','决定去公园')
    done()
    assert '周末去哪' in prompt(-2) and '500以内' in prompt(-2)
    expect(loc('#meeting-bar')).to_be_hidden()
    assert not errors,errors
    choose('circle-settings')
    loc('#circle-content [type=checkbox]').nth(1).check()
    press('保存偏好')
    ask('@阿棠 说句话',{'text':'公开消息','privateToUser':'隐秘12345'})
    done()
    expect(loc('#contacts')).to_contain_text('(1)')
    assert '隐秘12345' not in page.evaluate("JSON.stringify(Object.entries(localStorage).filter(([k])=>!k.startsWith('weizuo.dm.')))")
    click('contacts')
    loc('.contact').first.get_by_text('私聊',exact=True).click()
    expect(loc('#aside-history')).to_contain_text('隐秘12345')
    click('relay')
    loc('#circle-content textarea').fill('单独转告')
    loc('#circle-content select').last.select_option('ask')
    queue.extend(['林序回答','林序说可以'])
    press('确认转达')
    expect(loc('#aside-history')).to_contain_text('林序说可以')
    assert '隐秘12345' not in prompt(-2) and '单独转告' in prompt(-2)
    loc('#aside-chat .close').click()
    ask('@阿棠 明晚八点提醒我复盘','好')
    done()
    press('设为约定')
    press('保存约定')
    expect(loc('#circle-content')).to_contain_text('提醒我复盘')
    page.keyboard.press('Escape')
    page.evaluate("""()=>{const k='weizuo.appointments',a=JSON.parse(localStorage[k]);a[0].time=Date.now()-100;localStorage[k]=JSON.stringify(a);document.dispatchEvent(new Event('visibilitychange'));}""")
    expect(loc('#due-bar')).to_be_visible()
    press('查看约定')
    press('完成')
    page.keyboard.press('Escape')
    choose('eyes')
    loc('#circle-content select').nth(1).select_option('brief')
    loc('#circle-content textarea').fill('仅有背景563')
    press('应用知情范围')
    page.keyboard.press('Escape')
    ask('@阿棠 原来的消息呢','看不到')
    done()
    assert '公开消息' not in prompt(-1)
    choose('topic-open')
    loc('#circle-content input').uncheck()
    press('开始新话题')
    ask('@阿棠 现在呢','只有背景')
    done()
    assert '仅有背景563' in prompt(-1)
    assert not errors,errors
    choose('kits')
    press('读书会')
    press('安装并启用')
    page.keyboard.press('Escape')
    ask('@阿棠 读什么','小王子')
    done()
    assert '读书会' in prompt(-1)
    choose('mystery')
    press('发放秘密任务')
    loc('#circle-content textarea').fill('我的线索在这里')
    queue.extend(['甲的证词','乙的证词','丙的证词'])
    press('公开我的发言')
    expect(loc('#circle-content')).to_contain_text('等你投票')
    assert len(set(json.loads(c['messages'][1]['content'])['你的任务'] for c in calls[-3:]))==3
    loc('#circle-content select').select_option('1')
    queue.extend(['1','1','1'])
    press('确认投票')
    expect(loc('#circle-content')).to_contain_text('信件在')
    page.keyboard.press('Escape')
    choose('circle-settings')
    loc('#circle-content select').last.select_option('1')
    press('保存偏好')
    choose('independent')
    ask('@阿棠 @林序 独立测试','先答者暗号123','后答')
    done()
    assert '先答者暗号123' not in prompt(-1)
    choose('hosted')
    ask('@阿棠 @林序 恢复测试','已经开场',None)
    expect(loc('#status')).to_contain_text('林序 正在输入')
    click('stop')
    done()
    page.reload()
    expect(loc('#meeting-bar')).to_contain_text('上一步状态未知')
    page.once('dialog',lambda dialog:dialog.accept())
    queue.extend(['继续发言','汇报'])
    press('继续')
    done()
    assert '名字是林序' in prompt(-2) and '已经开场' in prompt(-2)
    choose('circle-settings')
    loc('#circle-content [type=number]').fill('0.000001')
    press('保存偏好')
    choose('independent')
    ask('@阿棠 @林序 测试预算')
    done()
    expect(loc('#status')).to_contain_text('预算不足')
    assert not errors,errors
    choose('circle-settings')
    loc('#circle-content [type=number]').fill('')
    press('保存偏好')
    click('continuous')
    loc('#continuous-topic').fill('连续辩题')
    for name in ('阿棠','林序'):
        page.get_by_role('checkbox',name=name,exact=True).check()
    queue.extend(['首轮发言',None])
    loc('#continuous-form [type=submit]').click()
    expect(loc('#status')).to_contain_text('林序 正在输入')
    click('stop')
    done()
    page.reload()
    page.once('dialog',lambda dialog:dialog.accept())
    queue.extend(['第二人','三','四','五','六'])
    press('继续')
    done()
    assert '名字是林序' in prompt(-5) and '首轮发言' in prompt(-5)
    expect(loc('#meeting-bar')).to_be_hidden()
    choose('kits')
    loc('#circle-content input[type=file]').set_input_files({'name':'kit.json','mimeType':'application/json','buffer':json.dumps({'name':'测试规则','rules':'每次发言从问候开始'}).encode()})
    expect(loc('#circle-content textarea')).to_have_value('每次发言从问候开始')
    loc('#circle-content select').select_option('xu')
    press('安装并启用')
    page.keyboard.press('Escape')
    ask('@阿棠 @林序 对比规则','好','收到')
    done()
    assert '测试规则' not in prompt(-2) and '测试规则' in prompt(-1)
    page.evaluate("""()=>{
      const store=JSON.parse(localStorage['weizuo.conversations']);
      store.rooms[0].welcome=true;
      localStorage['weizuo.conversations']=JSON.stringify(store);
      localStorage['weizuo.initiative.home']=JSON.stringify({enabled:true,start:'00:00',end:'00:00',budget:100,purse:100});
      const roles=JSON.parse(localStorage['weizuo.roles']||'null');
      if(roles) localStorage['weizuo.roles']=JSON.stringify(roles.map(r=>({...r,routine:{start:'00:00',end:'00:00'}})));
    }""")
    page.reload()
    choose('circle-settings')
    expect(loc('#circle-content [type=checkbox]').first).to_be_checked()
    page.keyboard.press('Escape')
    assert not errors,errors
    page.close()
    page=browser.new_page()
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.add_init_script("""
      const timer=setTimeout;
      window.setTimeout=(fn,ms,...args)=>timer(fn,Math.min(ms,30),...args);
      localStorage.setItem('weizuo.key','offline-only');
      localStorage.setItem('weizuo.initiative.home',JSON.stringify({enabled:true,start:'00:00',end:'00:00',budget:1,purse:1}));
      localStorage.setItem('weizuo.roles',JSON.stringify([
        {id:'hello',title:'朋友',name:'小竹',tone:'green',persona:'开朗',routine:{start:'00:00',end:'00:00'}}
      ]));
    """)
    page.route('https://api.deepseek.com/**',mock)
    page.goto(url)
    expect(page.locator("#table")).to_be_enabled()
    loc=page.locator
    choose('circle-settings')
    loc('#circle-content input[type=checkbox]').first.check()
    press('保存偏好')
    queue.append('早上好，见到你真开心')
    click('new-chat')
    expect(loc('#messages')).to_contain_text('早上好')
    done()
    assert '新会话' in prompt(-1)
    print("Passed messages, search, topic isolation, wait/resume, reminders, relays, scope, games, kits, caps and welcome.")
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
