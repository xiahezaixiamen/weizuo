import os
from playwright.sync_api import sync_playwright, expect

if os.getenv('WEIZUO_TEST_DB') != 'disposable':
    raise SystemExit('Use local/test_memory.py')
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome')
    p = browser.new_page()
    p.set_default_timeout(5500)
    p.on('dialog', lambda d:d.accept())
    p.on('pageerror', lambda e: print(e.stack))
    p.on('response',lambda r: print(r.url,r.status) if r.status>=400 else None)
    p.add_init_script("localStorage.setItem('weizuo.key','fake')")
    calls=[]
    def mock(route):
        calls.append(route.request.post_data_json)
        route.fulfill(json={'choices':[{'message':{'content':'测试回复'}}]})
    p.route('https://api.deepseek.com/**',mock)
    p.goto('http://127.0.0.1:18767/')
    p.click('#open-backup')
    with p.expect_navigation():
        p.click('#store-enter')
    p.locator('#members .member').first.click()
    p.click('#local-memory summary')
    for _ in range(2):
        p.click('#memory-add')
        p.click('#paste-chat')
        p.fill('#paste-text','我：天气不错\n小满：那年暑假咱俩去厦门看海，还吃了沙茶面。电话13812345678\n小满：最近真的不想再去公司了，每天看到领导就烦。')
        p.click('#paste-read')
        expect(p.locator('#import-plan')).to_contain_text('选中 3')
        p.click('#memory-save')
        expect(p.locator('#chat-import')).not_to_be_visible()
        expect(p.locator('#memory-state')).to_contain_text('跳过重复 '+str(3*_))
        expect(p.locator('#memory-state')).to_contain_text('3 条记录')
        expect(p.locator('#memory-state')).to_contain_text('3 / 3',timeout=15000)
    assert not calls
    assert not p.is_checked('#memory-enable')
    p.fill('#memory-query','你之前是不是想辞职？')
    p.click('#memory-find')
    expect(p.locator('#memory-matches')).to_contain_text('领导')
    assert not calls
    with p.expect_response('**/memory/enable') as res:
        p.check('#memory-enable')
    assert res.value.ok
    p.click('#profile .close')
    p.click('#contacts')
    p.locator('.contact').first.get_by_text('私聊',exact=True).click()
    for i in range(13):
        p.fill('#aside-text','第'+str(i)+'句')
        p.click('#aside-send')
        expect(p.locator('#aside-status')).to_have_text('')
    p.fill('#aside-text','你还记得厦门旅行吃了什么吗')
    with p.expect_response('**/memory/search') as response:
        p.click('#aside-send')
    expect(p.locator('#aside-history')).to_contain_text('测试回复')
    import json
    expect(p.locator('#aside-status')).to_have_text('')
    payload=json.loads(calls[-1]['messages'][-1]['content'])
    assert len(payload['私密对话'])==12 and len(payload['历史片段'])==1
    print('12 recent messages and 1 relevant passage')
    assert '沙茶面' in str(calls[-1]) and '13812345678' not in str(calls[-1])
    query = response.value.request.post_data_json
    def search(**kw):
        return p.request.post('http://127.0.0.1:18767/store/memory/search',data={**query,**kw},
            headers={'Origin':'http://127.0.0.1:18767'})
    assert not search(chat='other').json()['hits']
    assert search(role='unknown').status==400
    assert '领导' in str(search(query='你之前是不是想辞职？').json())
    p.click('#aside-chat .close')
    p.locator('#members .member').first.click()
    p.click('#local-memory summary')
    p.click('#memory-clear')
    expect(p.locator('#memory-state')).to_contain_text('0 条记录')
    assert not search().json()['hits']
    browser.close()
    print('Memory UI passed')
