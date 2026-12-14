const host = 'http://127.0.0.1:18765';
const here = location.origin === host;
const $ = id => document.getElementById(id);
const prefs = location.origin === 'https://xiahezaixiamen.github.io' ? sessionStorage : window.localStorage;
const mode = 'weizuo.database', pair = 'weizuo.pair';
const managed = /^weizuo\.(roles|conversations|appointments|chat(?:\..+)?|(?:dm|whisper|usage|notebooks|meeting|models|chair|spent)\..+)$/;
const native = window.localStorage;
const values = Object.create(null), dirty = new Set();
let revision = 0, timer, writing = false;
export const postgres = prefs.getItem(mode) === 'postgres';

async function request(action, body = {}) {
  const headers = {'Content-Type':'application/json'};
  if (!here) headers['X-Weizuo-Pair'] = $('store-code').value.trim() || prefs.getItem(pair) || '';
  if (!here && !headers['X-Weizuo-Pair']) throw Error('请先填写本机配对码，再测试连接。');
  let res;
  try {
    res = await fetch(host + '/store/' + action, {method:'POST', headers, credentials:'omit',
      redirect:'error', signal:AbortSignal.timeout(action === 'status' ? 10000 : 20000), body:JSON.stringify(body)});
  } catch (e) {
    if (e.name === 'TimeoutError') throw Error('连接超时，请检查本机服务和浏览器的本地网络权限后重试。');
    throw Error('无法连接。请先运行“启动围坐.cmd”，再在浏览器的站点设置中允许访问本地网络。');
  }
  if (res.status === 409) throw Error('其他窗口已更新数据库。本页改动未保存，请先保留改动再刷新。');
  if (res.status === 403) throw Error('请检查本机配对码。');
  if (res.status === 413) throw Error('单次写入超过 32 MB，请减少导入量。');
  if (!res.ok) throw Error('数据库请求失败，请检查本机服务。');
  return res.json();
}

export function memoryRequest(action, data) {
  if (!postgres) throw Error('请先切换到 PostgreSQL。');
  return request('memory/' + action, data);
}

function status(text) { $('store-status').textContent = text; }
function notify(text) {
  $('store-rescue').hidden = !text;
  $('store-warning').hidden = !text;
  $('store-warning').textContent = text;
}

if (postgres) {
  try {
    const info = await request('read');
    if (!info.values) throw Error('数据库尚无工作数据。');
    revision = info.revision;
    for (const [k,v] of Object.entries(info.values)) values[k] = JSON.stringify(v);
  } catch (e) {
    $('store-error').textContent = e.message;
    $('store-retry').onclick = () => location.reload();
    $('store-fallback').onclick = () => { prefs.removeItem(mode); location.reload(); };
    $('store-failure').showModal();
    $('store-failure').oncancel = e => e.preventDefault();
    if (location.origin === 'https://weizuo.example') window.chrome?.webview?.postMessage('ready');
    await new Promise(() => {});
  }
}

function decode(k,raw) {
  return raw == null ? null : k.startsWith('weizuo.chair.') ? raw : JSON.parse(raw);
}

async function flush() {
  if (writing || !dirty.size) return;
  writing = true;
  const keys = [...dirty];
  dirty.clear();
  try {
    const changes = Object.fromEntries(keys.map(k => [k,decode(k,values[k])]));
    const info = await request('write',{revision,changes});
    revision = info.revision;
    notify('');
    status('已保存到 PostgreSQL · 版本 ' + revision);
  } catch (e) {
    keys.forEach(k=>dirty.add(k));
    notify('未保存 · ' + e.message + ' 点击重试');
    status(e.message);
    clearTimeout(timer);
    writing = false;
    return;
  }
  writing = false;
  if (dirty.size) flush();
}

function mark(k) {
  dirty.add(k);
  status("正在保存到 PostgreSQL…");
  clearTimeout(timer);
  timer = setTimeout(flush, 120);
}

// In PostgreSQL mode keep a working copy in memory. Never overwrite browser-mode records.
const deviceKey = k => /^weizuo\.(logs|initiative)(\.|$)/.test(k) ? 'pg.'+k : k;
const adapter = Object.create({
  getItem(k) { return managed.test(k) ? values[k] ?? null : native.getItem(deviceKey(k)); },
  setItem(k,v) {
    if (!managed.test(k)) return native.setItem(deviceKey(k),v);
    if (values[k] !== String(v)) { values[k] = String(v); mark(k); }
  },
  removeItem(k) {
    if (!managed.test(k)) return native.removeItem(deviceKey(k));
    if (k in values) { delete values[k]; mark(k); }
  }
});
export const store = postgres ? new Proxy(adapter,{
  ownKeys:()=>Object.keys(values),
  getOwnPropertyDescriptor:(_,k)=>k in values ? {enumerable:true,configurable:true} : undefined
}) : native;

if (postgres) {
  $('store-warning').onclick = flush;
  $('store-rescue').onclick = () => {
    const changes = Object.fromEntries([...dirty].map(k => [k,decode(k,values[k])]));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({revision,changes})],{type:'application/json'}));
    a.download = 'weizuo-unsaved-' + Date.now() + '.json';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  window.addEventListener('beforeunload',e=>{
    if (dirty.size || writing) { e.preventDefault(); e.returnValue = ''; }
  });
  document.addEventListener('visibilitychange',()=>{ if(document.hidden) flush(); });
}

export function initStore(state, expandHistory, expandProfile) {
  $('store-mode').textContent = postgres ? 'PostgreSQL · 本机' : '浏览器存储';
  if (postgres) status('已读取 PostgreSQL · 版本 ' + revision);
  $('store-pair').hidden = here || postgres;
  $('store-enter').hidden = postgres;
  $('store-leave').hidden = !postgres;
  $('store-leave').onclick = () => {
    if (dirty.size || writing) return status('还有改动未保存，请稍后重试。');
    prefs.removeItem(mode);
    prefs.removeItem(pair);
    location.reload();
  };
  const test = $('store-test'), enter = $('store-enter');
  function setConnecting(busy) {
    test.disabled = enter.disabled = busy;
    test.textContent = busy ? '连接中…' : '测试连接';
    if (busy) status('正在连接本机服务，请在浏览器弹窗中允许访问本地网络。');
  }
  test.onclick = async () => {
    setConnecting(true);
    try {
      const info = await request('status');
      status(!info.revision ? '已连接 · 空库，可迁移当前数据' :
        '已连接 · 版本 ' + info.revision + (postgres && revision !== info.revision ? '，请刷新读取新版本' : ''));
    } catch (e) { status(e.message); }
    finally { setConnecting(false); }
  };
  enter.onclick = async () => {
    if (state().busy) return status('请等当前对话完成后再迁移。');
    setConnecting(true);
    try {
      const info = await request('status');
      status('已连接 · ' + (info.revision ? '版本 ' + info.revision : '空库，可迁移当前数据'));
      if (info.revision) {
        if (!confirm('打开数据库里的角色和会话？本浏览器原数据会保留，不会合并。')) return;
      } else {
        if (!confirm('将当前角色、档案、群聊、私聊、悄悄话和用量复制到本机 PostgreSQL？浏览器原件会保留。')) return;
        const changes = {};
        for (const k of Object.keys(native).filter(k=>managed.test(k))) {
          const v = decode(k,native.getItem(k));
          if (k === 'weizuo.conversations') {
            for (const room of v.rooms) for (const [id,p] of Object.entries(room.chatProfiles ?? {}))
              room.chatProfiles[id] = expandProfile(p);
          }
          changes[k] = /^weizuo\.chat(\.|$)/.test(k) ? expandHistory(v) : v;
        }
        changes['weizuo.roles'] = state().roster;
        await request('write',{revision:0,changes});
      }
      if (!here && $('store-code').value.trim()) prefs.setItem(pair,$('store-code').value.trim());
      prefs.setItem(mode,'postgres');
      location.reload();
    } catch (e) { status(e.message); }
    finally { setConnecting(false); }
  };
}
