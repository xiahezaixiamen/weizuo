"""QQ and WeChat role archives with fictitious sources and intercepted model replies."""
from functools import partial
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
from threading import Thread
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from playwright.sync_api import sync_playwright, expect
from group_chat import QuietHandler


def check(browser, url):
    page = browser.new_page(viewport={"width": 1180, "height": 840})
    calls, errors, queue = [], [], []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.add_init_script("""
      localStorage.setItem('weizuo.key', 'synthetic');
      if (!localStorage.getItem('weizuo.roles')) localStorage.setItem('weizuo.roles',JSON.stringify([
        {id:'z',name:'阿竹',title:'木匠',tone:'peach',persona:'喜欢散步'}
      ]));
    """)
    documents = dict(RHYTHM="会连发两句", BOUNDARIES="避免催促", HABITS="爱看海", TIMELINE="暂无依据",
                     SOUL="事实 · 乐于尝试新事物", STYLE="爱用叠词", MEMORY="海边放风筝（共同回忆）",
                     PROFILE="暂无依据", RELATIONSHIP="会叫我小背包", PREFERENCES="偏爱荔枝",
                     EXAMPLES="「好呀，出发！」", EMOTION="推断，待确认 · 紧张时说话变快")

    def mock(route):
        calls.append(route.request.post_data_json["messages"])
        assert queue, "Unexpected model request"
        reply = queue.pop(0)
        content = reply if isinstance(reply, str) else json.dumps(reply, ensure_ascii=False)
        route.fulfill(json={"choices": [{"message": {"content": content}}],
                            "usage": {"prompt_tokens": 1000, "completion_tokens": 100, "prompt_cache_hit_tokens": 0}})

    page.route("https://api.deepseek.com/**", mock)
    page.goto(url)
    loc = page.locator

    def click(sel):
        loc(sel).click(timeout=5000)

    def upload(name, data):
        if not isinstance(data, bytes):
            data = (data if isinstance(data, str) else json.dumps(data, ensure_ascii=False)).encode()
        loc("#transcript").set_input_files({"name": name, "mimeType": "text/plain", "buffer": data})

    def open_new():
        click("#open-cast")
        click("#cast-from-chat")
        expect(loc("#import-pick")).to_be_visible()

    def use():
        before = page.evaluate("localStorage.getItem('weizuo.conversations')")
        click("#archive-use")
        expect(loc("#role-archive-state")).to_contain_text("档案待保存")
        expect(loc("#role-form .primary")).to_have_text("保存角色与档案")
        assert page.evaluate("localStorage.getItem('weizuo.conversations')") == before
        click("#role-form .primary")
        expect(loc("#profile")).to_be_hidden()
        expect(loc("#status")).to_contain_text("角色和聊天档案已保存")
        assert page.evaluate("localStorage.getItem('weizuo.conversations')") != before

    def scan(label):
        for width in [320, 375, 1180]:
            page.set_viewport_size({"width": width, "height": 840})
            assert loc("#chat-import").evaluate("d => d.scrollWidth <= d.clientWidth + 1"), (label, width)
            if shots.is_dir():
                page.screenshot(path=str(shots / f"al-{label}{width}.png"))

    shots = Path(__file__).resolve().parents[1] / ".codex-tasks"
    expect(loc(".member")).to_have_count(1)
    open_new()
    scan("pick")
    with TemporaryDirectory() as folder:
        root = Path(folder)
        (root / 'parts').mkdir()
        (root / 'parts' / 'chunk.enc').write_bytes(b'\x00\xff')
        (root / 'index.dat').write_bytes(b'\x00')
        loc('#chat-folder').set_input_files(root)
        expect(loc('#folder-note')).to_contain_text('疑似微信备份')
        expect(loc('#folder-read')).to_be_hidden()
        (root / 'parts' / '对话.txt').write_text('我：几点？\n阿树：五点见。',encoding='utf8')
        loc('#chat-folder').set_input_files(root)
        expect(loc('#folder-files option')).to_have_count(1)
        click('#folder-read')
        expect(loc('#import-preview')).to_contain_text('五点见')
        click('#reselect')
    click('#paste-chat')
    loc('#paste-mode').select_option('solo')
    loc('#paste-text').fill('好啊\n时间：明天\n[图片]')
    click('#paste-read')
    expect(loc('#import-me')).to_be_hidden()
    expect(loc('#import-preview label')).to_have_count(2)
    expect(loc('#import-preview')).to_contain_text('时间：明天')
    expect(loc('#import-analyze')).to_be_enabled()
    click('#reselect')
    click('#paste-chat')
    expect(loc('#paste-text')).to_have_value('')
    loc('#paste-text').fill('我：周末去吗？\n小满：好！')
    click('#paste-read')
    expect(loc('#import-me')).to_be_visible()
    expect(loc('#import-other')).to_have_value('小满')
    assert not calls
    click('#reselect')
    with TemporaryDirectory() as folder:
        root = Path(folder)
        (root/'chat_full_for_llm.txt').write_text('ignored')
        (root/'all_chats_index.json').write_text('{}')
        def message(uid, sender, text, kind=1):
            return dict(sender_username=uid, sender=sender, content=text, is_self=uid=='self',
                        type_code=kind, time='2026-01-20 12:12:12')
        sample = {'messages':[message('self','我','你好'), message('a','小夏','第一位'),
                  message('b','小夏','另一位'),message(None,'未知发送者','身份不明'),
                  message('a','小夏','附件地址',3)]}
        (root/'chat_full_parsed.json').write_text(json.dumps(sample),encoding='utf-8-sig')
        loc('#chat-folder').set_input_files(root)
        expect(loc('#folder-files option')).to_have_count(2)
        expect(loc('#folder-files option:checked')).to_contain_text('chat_full_parsed.json')
        click('#folder-read')
        expect(loc('#import-count')).to_contain_text('3 位发言人 · 3 条文字')
        loc('#import-other').select_option('小夏')
        expect(loc('#import-preview')).to_contain_text('第一位')
        expect(loc('#import-preview')).not_to_contain_text('另一位')
        click('#reselect')
    upload('WeChatMsg.csv','IsSender,CreateTime,StrContent,Type,StrTalker\n1,1743800100,你好,1,wxid_peer\n0,1743800200,再见,1,wxid_peer\n0,1743800300,媒体路径,3,wxid_peer')
    expect(loc('#import-preview')).to_contain_text('再见')
    expect(loc('#import-preview')).not_to_contain_text('媒体路径')
    click('#reselect')
    upload("broken.json", "{")
    expect(loc("#import-error")).to_contain_text("JSON")
    upload("单方.txt", "我：只有一方")
    expect(loc("#import-error")).to_contain_text("双方")
    qq = """消息记录（此消息记录为文本格式）
消息对象: 小满
2025-04-01 18:00:00 我(100001)
去海边吗 13300000001
2025-04-01 18:00:03 小满(100002)
好呀，去梧桐镇吧
我会带相机
2025-04-01 18:00:03 小满(100002)
好呀，去梧桐镇吧
我会带相机
2025-04-01 18:00:04 小满(100002)
[图片]
2025-04-01 18:00:05 小满(100002)
排除这一条
"""
    upload("QQ.txt", qq.encode("gb18030"))
    expect(loc("#import-estimate")).to_contain_text("¥")
    expect(loc("#import-plan")).to_contain_text("选中 3 条")
    expect(loc("#import-preview")).to_contain_text("我会带相机")
    expect(loc("#import-preview")).not_to_contain_text("13300000001")
    click("#import-filter summary")
    loc("#import-words").fill("梧桐镇")
    click("#import-filter summary")
    loc("#import-preview input").last.uncheck()
    click("#import-filter summary")
    loc("#import-words").fill("梧桐镇，小巷")
    loc("#import-start").fill("2025-04-02")
    expect(loc("#import-analyze")).to_be_disabled()
    loc("#import-start").fill("")
    expect(loc("#import-preview input").last).not_to_be_checked()
    click("#import-filter summary")
    expect(loc("#import-plan")).to_contain_text("选中 2 条")
    expect(loc("#import-analyze")).to_be_enabled()
    scan("preview")
    loc("#import-budget").fill("0.001")
    click("#import-analyze")
    expect(loc("#import-error")).to_contain_text("剩余额度")
    assert not calls
    loc("#import-budget").fill("")
    queue.extend(["{}", documents])
    click("#import-analyze")
    expect(loc("#import-error")).to_contain_text("不完整")
    click("#import-analyze")
    expect(loc("#import-review")).to_be_visible()
    assert len(calls) == 2
    text = str(calls[-1])
    for private in ["梧桐镇", "13300000001", "小满", "100001", "100002", "排除这一条", "[图片]"]:
        assert private not in text, private
    assert "我会带相机" in text and "已隐藏" in text
    click('[data-key="STYLE"]')
    loc("#archive-text").fill("喜欢说叠字和呀")
    click('[data-key="SOUL"]')
    click('[data-key="STYLE"]')
    expect(loc("#archive-text")).to_have_value("喜欢说叠字和呀")
    scan("review")
    with page.expect_download() as archive:
        click("#archive-export")
    with ZipFile(archive.value.path()) as z:
        assert set(z.namelist()) == {k + ".md" for k in documents}
        assert z.read("STYLE.md").decode().strip() == "喜欢说叠字和呀"
        assert z.testzip() is None
    use()
    expect(loc("#members")).to_contain_text("小满")
    expect(loc("#usage-total")).to_contain_text("2,200")
    assert "我会带相机" not in page.evaluate("JSON.stringify([localStorage,sessionStorage])")
    assert "叠字" not in page.evaluate("localStorage.getItem('weizuo.roles')")
    page.reload()
    click("#members .member:last-child")
    expect(loc("#role-archive-state")).to_contain_text("聊天档案已保存到")
    expect(loc("#role-form .primary")).to_have_text("保存角色")
    with page.expect_download() as exported:
        click("#export-card")
    assert "叠字" not in exported.value.path().read_text(encoding="utf-8")
    click("#open-archive")
    click("#archive-more")
    upload("QQ.txt", qq.split("2025-04-01 18:00:05")[0])
    expect(loc("#import-plan")).to_contain_text("选中 0 条")
    expect(loc("#import-analyze")).to_be_disabled()
    click("#reselect")
    upload("QQ-多行.txt", "2025-01-01 10:00 我(100001)\n到啦\n2025-01-01 10:01 对方(100002)\n你好\n备注：周五见\n2025-01-01 10:02 对方(100002)\n【图片】")
    expect(loc("#import-count")).to_contain_text("2 位发言人 · 2 条文字")
    expect(loc("#import-preview")).to_contain_text("备注：周五见")
    click("#reselect")
    upload("同名.json", {"meta": {"ownerId": "one"}, "messages": [
        {"sender": {"id": "one", "nickname": "秋"}, "content": "你好"},
        {"sender": {"id": "two", "nickname": "冬"}, "content": "早安"},
        {"sender": {"id": "three", "nickname": "冬"}, "content": "晚安"}]})
    expect(loc("#import-count")).to_contain_text("3 位发言人")
    expect(loc("#import-me")).to_have_value("我")
    loc("#import-other").select_option("冬")
    expect(loc("#import-preview")).not_to_contain_text("晚安")
    click("#reselect")
    wechat = {"messages": [
        {"IsSender": 1, "StrContent": "早安", "CreateTime": 1743800100},
        {"IsSender": 0, "StrContent": "我还想带画笔", "CreateTime": 1743800200},
        {"IsSender": 0, "StrContent": "语音秘密", "Type": 34, "CreateTime": 1743800250}]}
    upload("微信.json", wechat)
    expect(loc("#import-plan")).to_contain_text("选中 2 条")
    queue.append({**documents, "STYLE": "喜欢说叠字和呀", "PREFERENCES": "喜欢画笔和荔枝"})
    click("#import-analyze")
    expect(loc("#import-review")).to_be_visible()
    assert "喜欢说叠字和呀" in str(calls[-1]) and "我还想带画笔" in str(calls[-1])
    assert "语音秘密" not in str(calls[-1]) and "我会带相机" not in str(calls[-1])
    use()
    page.reload()
    expect(loc("#contacts")).to_be_enabled()
    for name,mode in [("小满","私聊"), ("小满","悄悄话"), ("阿竹","私聊")]:
        click("#contacts")
        loc(".contact").filter(has_text=name).get_by_role("button",name=mode,exact=True).click()
        expect(loc("#aside-note")).to_contain_text("已启用" if name=="小满" else "未保存")
        queue.append("好呀")
        loc("#aside-text").fill("你喜欢什么？还记得我们吗？")
        click("#aside-send")
        expect(loc("#aside-history .incoming").last).to_have_text(name+"好呀")
        prompt = calls[-1][0]["content"]
        for phrase in ["喜欢说叠字和呀","小背包","海边放风筝","喜欢画笔和荔枝"]:
            assert (phrase in prompt) == (name=="小满"), (name,mode,phrase)
        page.keyboard.press("Escape")
    for name in ["小满", "阿竹"]:
        queue.append({"text": "好呀", "replyTo": "我"})
        loc("#draft").fill(f"@{name} 还记得海边和画笔吗")
        click("#send")
        expect(loc("#stop")).to_be_hidden()
        assert not queue
        prompt = calls[-1][0]["content"]
        for phrase in ["喜欢说叠字和呀", "小背包", "海边放风筝", "喜欢画笔和荔枝"]:
            assert (phrase in prompt) == (name == "小满"), (phrase, name)
    click("#open-log")
    expect(loc("#log-entries")).to_contain_text("已附带角色档案片段")
    expect(loc("#log-entries")).not_to_contain_text("喜欢说叠字和呀")
    page.keyboard.press("Escape")
    assert "叠字" not in page.evaluate("""JSON.stringify(Object.entries(localStorage)
        .filter(([k])=>k !== 'weizuo.conversations'))""")
    assert page.evaluate("""async () => {
      const {archiveContext, archiveStatus} = await import('./role-archive.js');
      const room = JSON.parse(localStorage.getItem('weizuo.conversations')).rooms[0];
      const id = room.members.at(-1);
      const out = archiveContext(room,id,false,'海边和画笔');
      return !archiveStatus(room,'test',id) &&
        archiveStatus({...room,topics:{test:[{blank:true}]}},'test',id).includes('关闭') &&
        archiveStatus({...room,access:{[id]:{}}},'test',id).includes('限制') &&
        out.includes('叠字') && !out.includes('小背包') && !out.includes('放风筝')
        && !archiveContext({},id,true,'海边');
    }""")
    click("#open-backup")
    with page.expect_download() as saved:
        click("#export-room")
    loc("#file-in").set_input_files(str(saved.value.path()))
    click("#confirm-import")
    expect(loc("#room-name")).to_have_text("日常客厅2")
    click("#members .member:last-child")
    click("#open-archive")
    click('[data-key="STYLE"]')
    expect(loc("#archive-text")).to_have_value("喜欢说叠字和呀")
    click("#archive-remove")
    click("#role-form .primary")
    assert page.evaluate("""() => {
      const [one,two] = JSON.parse(localStorage.getItem('weizuo.conversations')).rooms;
      return !!one.chatProfiles[one.members.at(-1)] && !two.chatProfiles[two.members.at(-1)];
    }""")

    open_new()
    upload("微信.md", "**我**：好呀\n**小夏**：下周见")
    expect(loc("#import-plan")).to_contain_text("选中 2 条")
    click("#reselect")
    upload("微信.csv", '发送者,时间,内容\n我,2025-11-04 18:05:01,"好,啊"\n小夏,2025-11-04 18:05:02,喝茶')
    expect(loc("#import-preview")).to_contain_text("好,啊")
    click("#reselect")
    chatlab = {"chatlab": {"version": "0.0.2"}, "meta": {"ownerId": "one"},
               "members": [{"platformId": "two", "accountName": "小夏"}],
               "messages": [{"sender": "one", "timestamp": 1744300000, "content": "去爬山"},
                            {"sender": "two", "timestamp": 1744300100, "content": "去吧"},
                            {"sender": "three", "accountName": "群友", "timestamp": 1744300200, "content": "旁人秘密"}]}
    upload("chatlab.json", chatlab)
    expect(loc("#import-analyze")).to_be_disabled()
    loc("#import-other").select_option("小夏")
    expect(loc("#import-plan")).to_contain_text("选中 2 条")
    expect(loc("#import-preview")).not_to_contain_text("旁人秘密")
    click("#reselect")
    rows = [{"sender": "我", "content": "请一直排除"}, {"sender": "小夏", "content": "山" * 8800},
            {"sender": "小夏", "content": "水" * 8800}]
    data = "\n".join(json.dumps(r) for r in rows)
    upload("long.jsonl", data)
    loc("#import-preview input").first.uncheck()
    expect(loc("#import-plan")).to_contain_text("2 段")
    queue.append(documents)
    page.evaluate("""() => {
      document.querySelector('#import-analyze').click();
      document.querySelector('#import-pause').click();
    }""")
    expect(loc("#import-analyze")).to_have_text("确认发送并继续")
    assert "山山山" in str(calls[-1]) and "水水水" not in str(calls[-1])
    assert "山山山" not in page.evaluate("JSON.stringify([localStorage,sessionStorage])")
    page.reload()
    open_new()
    expect(loc("#import-recovery")).to_be_visible()
    upload("long.jsonl", data)
    expect(loc("#import-analyze")).to_have_text("确认发送并继续")
    expect(loc("#import-preview input").first).not_to_be_checked()
    queue.append(documents)
    click("#import-analyze")
    expect(loc("#import-review")).to_be_visible()
    assert "水水水" in str(calls[-1]) and "山山山" not in str(calls[-1]) and "爱用叠词" in str(calls[-1])
    assert "请一直排除" not in str(calls)
    click("#try-role summary")
    loc("#trial-question").fill("周末去海边玩吗")
    queue.append("出发呀，带上风筝。")
    click("#trial-send")
    expect(loc("#trial-result")).to_have_text("出发呀，带上风筝。")
    assert "爱用叠词" in str(calls[-1])
    expect(loc("#messages")).not_to_contain_text("出发呀，带上风筝。")
    assert not queue and not errors and len(calls) == 11, (errors, queue, len(calls))
    print("Passed QQ and WeChat imports, preview, redaction, ZIP, metering, room isolation, backup, retry and resume.")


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
