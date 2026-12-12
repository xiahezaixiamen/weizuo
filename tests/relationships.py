"""Exercise evolving relationships with synthetic roles and intercepted replies."""
from functools import partial
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright, expect
from group_chat import QuietHandler


def check(browser, url):
    p = browser.new_page(viewport={"width": 1160, "height": 850})
    errors, prompts, replies = [], [], []
    p.on("pageerror", lambda error: errors.append(str(error)))
    p.on("dialog", lambda dialog: dialog.accept())
    p.add_init_script("""
        const timer = setTimeout;
        window.setTimeout = (f, ms, ...args) => timer(f, Math.min(ms, 10), ...args);
        localStorage.setItem('weizuo.key', 'synthetic');
        if (!localStorage.getItem('weizuo.roles')) {
            // Hold the first room load so a fast click cannot race its initialization.
            const get = window.fetch;
            const ready = new Promise(resolve => window.releaseRoom = resolve);
            window.fetch = async (...args) => {
                if (String(args[0]).includes('roles.json')) await ready;
                return get(...args);
            };
            localStorage.setItem('weizuo.roles', JSON.stringify([
              {id:'pine', name:'松子', title:'摄影师', tone:'peach', persona:'喜欢拍照', memory:'松子独有的备忘'},
              {id:'mist', name:'山岚', title:'设计师', tone:'blue', persona:'习惯画草图', memory:'山岚独有的备忘'}
            ]));
        }
    """)

    def respond(route):
        assert route.request.url.endswith("/chat/completions")
        assert replies, "Relationship updates must not make extra requests"
        prompts.append(route.request.post_data_json["messages"][0]["content"])
        route.fulfill(json={"choices": [{"message": {"content": json.dumps(replies.pop(0), ensure_ascii=False)}}]})

    p.route("https://api.deepseek.com/**", respond)
    p.goto(url)
    loc = p.locator
    expect(loc("#open-library")).to_be_disabled()
    p.evaluate("window.releaseRoom()")
    expect(loc("#open-library")).to_be_enabled()

    def click(selector):
        loc(selector).click(timeout=4000)

    def send(text, *responses):
        before = len(prompts)
        replies.extend(responses)
        loc("#draft").fill(text)
        click("#send")
        expect(loc("#stop")).to_be_hidden()
        assert len(prompts) - before == len(responses) and not replies and not errors, (replies, errors)

    def graph():
        click("#open-library")
        click('[data-scope="relation"]')

    def room_editor():
        click("#open-rooms")
        click(".room-row:first-child button:last-child")

    def check_label(label):
        graph()
        expect(loc("#network line")).to_have_count(1)
        expect(loc("#bonds .bond-label")).to_have_text(label)
        click("#library .close")

    expect(loc(".member")).to_have_count(2)
    send("@全体 拍照去哪？",
         {"text": "我比较慢热。我喜欢看海。", "replyTo": "我"},
         {"text": "我习惯先画构图。", "replyTo": "松子", "stance": "补充"})
    assert "还没直接聊过" in prompts[-1] and "松子独有的备忘" not in prompts[-1]
    check_label("初识")
    notices = loc("#messages .bond-notice")
    labels = loc("#messages .bond-notice .bond-label")
    expect(notices).to_have_count(0)
    send("@松子 觉得呢", {"text": "先选海边吧。", "replyTo": "山岚", "stance": "认同"})
    assert "我习惯先画构图" in prompts[-1] and "山岚独有的备忘" not in prompts[-1]
    expect(notices).to_have_count(0)
    send("@山岚 还有呢", {"text": "一起去海边吧。", "replyTo": "松子", "stance": "认同", "delivery": "voice"})
    assert "我喜欢看海" in prompts[-1] and "我比较慢热" in prompts[-1]
    expect(labels).to_have_text(["渐有默契"])
    expect(notices).to_contain_text("初识")
    expect(loc("#messages > :last-child:has(.voice-message) .bond-notice")).to_have_count(1)
    expect(loc("#messages > *")).to_have_count(7)
    expect(loc("#latest")).to_be_hidden()
    check_label("渐有默契")

    # A change of mind is not a challenge. Genuine two-way objections can change the trend.
    send("@松子 时间呢", {"text": "我改主意了。", "replyTo": "山岚", "stance": "修正"})
    expect(notices).to_have_count(1)
    for i in range(5):
        a, b = ("山岚", "松子") if i % 2 == 0 else ("松子", "山岚")
        send("@" + a + " 再想想", {"text": "不同意在正午拍照" + str(i), "replyTo": b, "stance": "质疑"})
    check_label("良性竞争")
    expect(labels).to_have_text(["渐有默契", "求同存异", "良性竞争"])
    expect(loc("#messages > :last-child .bond-notice")).to_have_count(0)
    expect(loc("#messages > *")).to_have_count(19)
    for width in (320, 375, 510, 1160):
        p.set_viewport_size({"width": width, "height": 810})
        assert notices.evaluate_all("""nodes => nodes.every(n => {
            const box = n.getBoundingClientRect(), row = n.parentNode.getBoundingClientRect();
            return n.scrollWidth <= n.clientWidth + 1 && Math.abs(box.left + box.right - row.left - row.right) < 2;
        })""")
    notices.nth(1).click()
    expect(loc("#library")).to_be_hidden()
    expect(loc("#history-pair")).to_have_value("mist/pine")
    expect(loc(".milestone.highlighted")).to_contain_text("不同意在正午拍照1")
    click(".milestone.highlighted button")
    expect(loc("#messages > :focus .bubble")).to_have_text("不同意在正午拍照1")
    p.reload()
    expect(labels).to_have_text(["渐有默契", "求同存异", "良性竞争"])
    click("#new-chat")
    send("@松子 换个话题", {"text": "好的", "replyTo": "我"})
    expect(notices).to_have_count(0)
    assert "良性竞争" in prompts[-1] and "不同意在正午拍照4" in prompts[-1] and "我习惯先画构图" in prompts[-1]
    graph()
    click(".bond")
    expect(loc("#bond-detail")).to_contain_text("我喜欢看海")
    expect(loc("#bond-detail")).to_contain_text("我习惯先画构图")
    expect(loc("#bond-detail")).to_contain_text("不同意在正午拍照4")
    expect(loc("#bond-detail")).to_contain_text("最近 8 次")
    expect(loc("#facts .fact")).to_have_count(9)
    click("#bond-detail button:first-of-type")
    expect(loc("#history-pair")).to_have_value("mist/pine")
    expect(loc("#history-list .bond-label")).to_have_text(["良性竞争", "求同存异", "渐有默契", "初识"])
    expect(loc(".history-change").first).to_contain_text("求同存异")
    expect(loc(".history-change").last).to_contain_text("初次接话")
    expect(loc(".milestone").first).to_contain_text("不同意在正午拍照3")
    expect(loc(".milestone").first).to_contain_text("4 次质疑")
    expect(loc(".milestone").last).to_contain_text("我习惯先画构图")
    expect(loc(".milestone button")).to_have_count(4)
    for width in (320, 375, 510, 1160):
        p.set_viewport_size({"width": width, "height": 810})
        for selector in ("#bond-history", "#history-scroll", ".milestone"):
            assert loc(selector).first.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    loc(".milestone button").first.click()
    expect(loc("#library")).not_to_be_visible()
    expect(loc("#messages > :focus")).to_contain_text("不同意在正午拍照3")
    loc(".conversation-name").filter(has_text="换个话题").click()
    graph()
    click(".bond")
    for width in (320, 375, 510, 1160):
        p.set_viewport_size({"width": width, "height": 810})
        assert loc("#library").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        assert loc(".bond").evaluate("el => el.scrollWidth <= el.clientWidth + 1")

    # Correcting and forgetting must recompute both the UI and the next prompt.
    click("#facts .fact:first-child .fact-actions button:first-child")
    loc("#fact-category").select_option("认同")
    loc("#fact-text").fill("中午也可以。")
    click("#fact-form .primary")
    expect(loc("#bond-detail")).not_to_contain_text("不同意在正午拍照4")
    click("#facts .fact:nth-child(2) .fact-actions button:last-child")
    expect(loc("#bonds .bond-label")).to_have_text("求同存异")
    expect(loc("#bond-detail")).not_to_contain_text("不同意在正午拍照3")
    click("#open-bond-history")
    expect(loc("#history-list .bond-label")).to_have_text(["求同存异", "渐有默契", "初识"])
    expect(loc("#history-list")).not_to_contain_text("不同意在正午拍照3")
    p.keyboard.press("Escape")
    expect(loc("#library")).to_be_visible()
    click("#library .close")
    loc(".conversation-name").filter(has_text="拍照去哪").click()
    expect(labels).to_have_text(["渐有默契", "求同存异"])
    loc(".conversation-name").filter(has_text="换个话题").click()
    send("@山岚 以前有不同意见吗", {"text": "有的。", "replyTo": "我"})
    assert "不同意在正午拍照4" not in prompts[-1] and "不同意在正午拍照3" not in prompts[-1]
    assert "我喜欢看海" in prompts[-1] and "求同存异" in prompts[-1]

    # A new member gets an open turn, not someone else's relationship memory.
    click("#add-role")
    loc("#role-name").fill("阿栗")
    loc("#role-title").fill("新伙伴")
    loc("#persona").fill("爱听音乐")
    click("#role-form .primary")
    click("#new-chat")
    send("聊聊周末", {"text": "打算看展。", "replyTo": "我"},
         {"text": "我也喜欢逛展。", "replyTo": "松子", "stance": "认同"})
    assert "你的名字是阿栗" in prompts[-1] and "还没直接聊过" in prompts[-1]
    assert all(s not in prompts[-1] for s in ("我喜欢看海", "我习惯先画构图", "不同意在正午拍照", "独有的备忘"))
    graph()
    expect(loc(".bond")).to_have_count(2)
    click("#network button:last-child")
    expect(loc("#network line")).to_have_count(1)
    expect(loc(".bond")).to_have_count(1)
    expect(loc("#bonds .bond-label")).to_have_text("初识")
    click("#open-bond-history")
    expect(loc("#history-member option:checked")).to_have_text("阿栗")
    expect(loc(".milestone")).to_have_count(1)
    expect(loc(".milestone")).to_contain_text("我也喜欢逛展")
    loc("#history-member").select_option("")
    expect(loc(".milestone")).to_have_count(4)
    loc("#history-pair").select_option("mist/pine")
    expect(loc(".milestone")).to_have_count(3)
    loc("#history-member").select_option(label="阿栗")
    expect(loc("#history-pair")).to_have_value("")
    expect(loc(".milestone")).to_have_count(1)
    click("#bond-history .close")
    expect(loc(".bond")).to_have_count(1)
    click("#library .close")

    # Removing a member hides their profile, adding back the same ID restores it.
    room_editor()
    loc("#space-members input").nth(1).uncheck()
    click("#room-form .primary")
    click("#new-chat")
    send("@松子 提到山岚", {"text": "了解。", "replyTo": "我"})
    assert "求同存异" not in prompts[-1] and "我习惯先画构图" not in prompts[-1]
    check_label("初识")
    click("#add-role")
    loc("#role-name").fill("山岚")
    loc("#role-title").fill("同名新人")
    loc("#persona").fill("喜欢散步")
    click("#role-form .primary")
    send("@山岚 你和松子见过吗", {"text": "刚认识", "replyTo": "我"})
    assert all(s not in prompts[-1] for s in ("求同存异", "我喜欢看海", "我习惯先画构图", "山岚独有的备忘"))
    check_label("初识")
    graph()
    click("#open-bond-history")
    loc("#history-member").select_option(label="山岚")
    expect(loc(".milestone")).to_have_count(0)
    loc("#history-member").select_option(label="山岚（已离开）")
    expect(loc(".milestone")).to_have_count(3)
    click("#bond-history .close")
    click("#library .close")
    room_editor()
    loc("#space-members input").last.uncheck()
    loc("#space-members input").nth(1).check()
    click("#room-form .primary")
    graph()
    expect(loc(".bond")).to_have_count(2)
    click("#library .close")
    click("#open-backup")
    with p.expect_download() as download:
        click("#export-room")
    loc("#file-in").set_input_files(str(download.value.path()))
    click("#confirm-import")
    expect(loc("#room-name")).to_have_text("日常客厅2")
    send("@山岚 还记得松子吗", {"text": "当然。", "replyTo": "我"})
    assert "我喜欢看海" in prompts[-1] and "求同存异" in prompts[-1]
    graph()
    click("#open-bond-history")
    expect(loc(".milestone button")).to_have_count(4)
    click("#bond-history .close")
    click("#library .close")
    click(".conversation:last-child .conversation-remove")
    click("#delete-chat-form .danger")
    check_label("初识")
    graph()
    click("#open-bond-history")
    expect(loc(".milestone")).to_have_count(1)
    expect(loc(".milestone")).to_contain_text("我也喜欢逛展")
    click("#bond-history .close")
    click("#library .close")
    send("@山岚 再试", {"text": "好。", "replyTo": "我"})
    assert "我喜欢看海" not in prompts[-1] and "求同存异" not in prompts[-1]

    click("#open-rooms")
    click("#create-room")
    loc("#space-name").fill("另一个房间")
    click("#room-form .primary")
    send("@松子 认识阿栗吗", {"text": "第一次见。", "replyTo": "我"})
    assert "互动对象" not in prompts[-1] and "我也喜欢逛展" not in prompts[-1]
    expect(notices).to_have_count(0)
    graph()
    expect(loc("#network line")).to_have_count(0)
    expect(loc("#bonds")).to_be_hidden()
    click("#open-bond-history")
    expect(loc("#history-list")).to_contain_text("第一次接话")
    expect(loc(".milestone")).to_have_count(0)
    click("#bond-history .close")
    click("#library .close")

    # A cross-chat transition belongs to the reply that changed the relationship.
    send("@山岚 去哪", {"text": "去海边。", "replyTo": "松子", "stance": "认同"})
    send("@松子 一起吗", {"text": "一起。", "replyTo": "山岚", "stance": "认同"})
    click("#new-chat")
    send("@松子 怎么走", {"text": "坐地铁吧。", "replyTo": "我"})
    send("@山岚 你呢", {"text": "我也坐地铁。", "replyTo": "松子", "stance": "认同"})
    expect(labels).to_have_text(["渐有默契"])
    graph()
    click("#facts .fact:first-child .fact-actions button:first-child")
    loc("#fact-category").select_option("交流")
    click("#fact-form .primary")
    click("#library .close")
    expect(labels).to_have_text(["逐渐熟悉"])
    click(".conversation:last-child .conversation-remove")
    click("#delete-chat-form .danger")
    expect(notices).to_have_count(0)
    expect(loc("#messages > :last-child .bubble")).to_have_text("我也坐地铁。")
    graph()
    click("#facts .fact .fact-actions button:last-child")
    click("#library .close")

    # Imported, multi-day history can be long and may lack source chat links.
    p.evaluate("""() => {
        const data = JSON.parse(localStorage.getItem('weizuo.conversations'));
        const room = data.rooms.find(r => r.name === '另一个房间');
        const [a, b] = room.members;
        for (let i = 0; i < 288; i++) {
          room.facts.push({id:'test'+i, scope:'relation', owner:i%2?a:b, other:i%2?b:a,
            text:'记录 <b>' + i + '</b>', category:i%16<8 ? '认同' : '质疑',
            time:new Date(2025, 0, 1 + Math.floor(i / 96), 10, i % 96).getTime(), revisions:[]});
        }
        const key = 'weizuo.chat.' + data.selected;
        const history = JSON.parse(localStorage.getItem(key));
        const early = room.facts.find(f => f.id === 'test2');
        early.source = {chat:data.selected, index:history.length};
        const author = JSON.parse(localStorage.getItem('weizuo.roles')).find(r => r.id === early.owner);
        history.push({name:author.name, roleId:author.id, text:early.text, time:early.time});
        localStorage.setItem(key, JSON.stringify(history));
        localStorage.setItem('weizuo.conversations', JSON.stringify(data));
    }""")
    p.reload()
    expect(notices).to_have_count(1)
    notices.click()
    expect(loc(".milestone.highlighted")).to_contain_text("记录 <b>2</b>")
    expect(loc(".history-marker")).to_be_in_viewport()
    click("#bond-history .close")
    graph()
    click("#open-bond-history")
    expect(loc(".milestone")).to_have_count(30)
    expect(loc(".milestone button")).to_have_count(0)
    click("#history-more")
    expect(loc("#history-more")).to_be_hidden()
    expect(loc(".history-date")).to_have_text(["2025年1月3日", "2025年1月2日", "2025年1月1日"])
    expect(loc(".milestone").last).to_contain_text("记录 <b>0</b>")
    loc("#history-pair").select_option(index=1)
    expect(loc(".milestone")).to_have_count(30)
    assert loc("#history-scroll").evaluate("el => el.scrollTop === 0")
    click("#bond-history .close")

    # One-sided objections do not imply a rivalry. Support can later supersede it.
    assert p.evaluate("""async () => {
        const {relationships, relationshipHistory, impression, disputeFor} = await import('./relations.js');
        const room = {members:['a','b'], facts:[]};
        const add = (owner, category, text) => room.facts.push({
          scope:'relation', owner, other:owner === 'a' ? 'b' : 'a', category, text, time:room.facts.length
        });
        const pair = () => relationships(room)[0];
        add('a', '质疑', '担心预算不够');
        add('a', '质疑', '我喜欢运动吗？');
        add('a', '质疑', '我不喜欢走远路。');
        if (pair().label !== '常有分歧') return false;
        add('b', '质疑', '周末没车');
        if (pair().label !== '良性竞争') return false;
        for (let i = 0; i < 8; i++) add(i%2 ? 'a' : 'b', '认同', '没问题');
        const p = pair();
        const history = relationshipHistory([p]);
        if (history[0].label !== p.label || history[0].count !== 8 || history.at(-1).time !== 0) return false;
        const first = room.facts.shift();
        room.facts.push({...first, time:100, text:'更正后的内容', revisions:[{time:0}]});
        const corrected = relationshipHistory([pair()]).at(-1);
        if (corrected.time !== 0 || corrected.fact.text !== '更正后的内容') return false;
        return p.label === '默契搭档' && p.recent.length === 8 && p.events.length === 12 &&
          impression(p,'a').偏好 === '我不喜欢走远路。' &&
          disputeFor(p,t => t.includes('预算') ? 1 : 0).text === '担心预算不够';
    }""")
    assert not errors, errors
    print("Passed two-way memory, inline notices, relationship timeline, source links, filters, corrections, newcomers, room isolation, backup and deletion.")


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
