import {read, historyKey, notebookKey, modes, uid, stances, traits, moods} from './library.js?v=20261212-pace';
import {origins} from './life.js?v=20261212-pace';
import {sections, validArchive} from './role-archive.js?v=20261212-pace';
import {initStore,postgres} from "./database.js";
import {expandHistory,expandProfile,packProfile,packHistory,retire} from './storage.js';

const $ = id => document.getElementById(id);
const version = 1;
let ctx, timer, pending, dbPromise;
const status = text => $('backup-status').textContent = text;
const pack = (kind, contents) => ({app: 'weizuo', version, kind, time: Date.now(), ...contents});

function publicRole(role) {
  const {id, name, title, tone, photo, persona, nickname, voice, mood, cloudVoice, voiceRate, voiceMode} = role;
  const sliders = role.traits && Object.fromEntries(Object.keys(traits).map(k => [k, role.traits[k]]));
  const r=role.routine;
  const routine = r && {start:r.start,end:r.end,busy:r.busy,off:r.off};
  return {id, name, title, tone, photo, persona, routine, background:role.background, nickname, traits: sliders, voice, mood, cloudVoice, voiceRate, voiceMode};
}

// Build exports from an explicit allowlist. Never walk the origin's storage.
function capture(single) {
  const {rooms, room, roster, conversations} = ctx.state();
  const spaces = single ? [room] : rooms;
  // Former members can still own room history or memories. Retain these references
  // without including roles that have only participated in other rooms.
  const referenced = new Set();
  const archived = spaces.map(r => {
    for (const id of [...r.members,...(r.kits??[]).map(k=>k.owner),...Object.keys(r.access??{}), ...Object.keys(r.privateNotes), ...Object.keys(r.chatProfiles ?? {})]) referenced.add(id);
    for (const f of r.facts) {
      for (const id of [f.owner, f.other, ...f.audience ?? []]) referenced.add(id);
    }
    const chats = conversations.filter(c => c.roomId === r.id).map(c => {
      const messages = read(historyKey(c.id), []);
      const books = read(notebookKey(c.id), {});
      for (const message of messages) referenced.add(message.roleId);
      for (const id of Object.keys(books)) referenced.add(id);
      return {id: c.id, title: c.title, ...(c.manualTitle ? {manualTitle: true} : {}), messages, books};
    });
    return {...r, chats};
  });
  const people = single ? roster.filter(r => referenced.has(r.id)) : roster;
  const ids = new Set(people.map(r => r.id));
  const included = id => !id || ids.has(id);
  return pack(single ? 'room' : 'all', {
    roles: people.map(publicRole),
    rooms: archived.map(r => ({
      ...r, privateNotes: Object.fromEntries(Object.entries(r.privateNotes).filter(([id]) => ids.has(id))),
      chatProfiles: Object.fromEntries(Object.entries(r.chatProfiles ?? {}).filter(([id]) => ids.has(id)).map(([id,p])=>[id,expandProfile(p)])),
      facts: r.facts.filter(f => included(f.owner) && included(f.other))
        .map(f => f.audience ? {...f, audience: f.audience.filter(id => ids.has(id))} : f)
        .filter(f => f.audience?.length !== 0),
      chats: r.chats.map(c => ({
        ...c, books: Object.fromEntries(Object.entries(c.books).filter(([id]) => ids.has(id)))
      }))
    }))
  });
}

function download(data, name) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}));
  a.href = url;
  a.download = '围坐-' + name.replace(/[\\/:*?"<>|]/g, '-') + '-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportCard(role) {
  download(pack('card', {roles: [publicRole(role)]}), role.name);
}

function ensure(test) {
  if (!test) throw new Error('文件内容不完整或版本不兼容，未修改现有数据。');
}
const string = (s, size) => typeof s === 'string' && s.length <= size;
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id) && !Object.hasOwn(Object.prototype, id);
const plain = v => v && typeof v === 'object' && !Array.isArray(v);
const unique = arr => new Set(arr).size === arr.length;
const time = value => Number.isFinite(value) && value >= 0;
function checkRole(role) {
  ensure(validId(role.id) && string(role.name, 12) && role.name && !/[\s@＠]/u.test(role.name)
    && !['我', '全体'].includes(role.name) && string(role.title, 24) && role.title
    && ctx.tones.includes(role.tone) && string(role.persona, 24000) && role.persona);
  if (role.photo !== undefined) ensure(string(role.photo, 80000) &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(role.photo));
  ensure(string(role.nickname ?? '', 32) && string(role.voice ?? '', 500)
    && (!role.mood || moods.includes(role.mood) || role.mood === '自动'));
  ensure(string(role.background ?? '', 800));
  if (role.routine) {
    const {start,end,busy,off}=role.routine;
    ensure([start,end].every(t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) && typeof busy==='boolean' && typeof off==='boolean');
  }
  ensure(['stella', 'tide'].includes(role.cloudVoice ?? 'stella') && ['auto', 'text', 'voice'].includes(role.voiceMode ?? 'auto')
    && [0.8, 0.9, 1, 1.1, 1.25, 1.5].includes(role.voiceRate ?? 1));
  if (role.traits) ensure(Object.keys(traits).every(k => Number.isInteger(role.traits[k]) && role.traits[k] >= 0 && role.traits[k] <= 100));
}

function validate(data) {
  ensure(data?.app === 'weizuo' && data.version === version && time(data.time) && Array.isArray(data.roles) && data.roles.length);
  data.roles.forEach(checkRole);
  const ids = new Map(data.roles.map(r => [r.id, r.name]));
  ensure(ids.size === data.roles.length);
  if (data.kind === 'card') return ensure(ids.size <= 12);
  ensure(['room', 'all'].includes(data.kind) && Array.isArray(data.rooms) && data.rooms.length);
  for (const room of data.rooms) {
    ensure(validId(room.id) && string(room.name, 30) && room.name && string(room.rules, 1200) && Object.hasOwn(modes, room.mode));
    ensure(Array.isArray(room.members) && room.members.length > 0 && room.members.length <= 12
      && room.members.every(id => ids.has(id)) && unique(room.members.map(id => ids.get(id))));
    ensure(Array.isArray(room.chats) && room.chats.length && unique(room.chats.map(c => c.id)));
    ensure(plain(room.privateNotes) && plain(room.omitted) && Array.isArray(room.facts));
    for (const [id, text] of Object.entries(room.privateNotes)) ensure(ids.has(id) && string(text, 4000));
    ensure(plain(room.chatProfiles ?? {}));
    for (const [id, profile] of Object.entries(room.chatProfiles ?? {})) ensure(ids.has(id) && validArchive(profile));
    for (const chat of room.chats) {
      ensure(validId(chat.id) && string(chat.title, 120) && Array.isArray(chat.messages) && plain(chat.books));
      for (const m of chat.messages) {
        ensure(time(m.time) && string(m.name, 24) && string(m.text, 100000) && string(m.replyTo ?? '', 24));
        // Messages predating room support only have a display name.
        ensure(m.roleId == null || ids.has(m.roleId));
        ensure(m.replyIndex == null || (Number.isInteger(m.replyIndex) && m.replyIndex >= 0 && m.replyIndex < chat.messages.length));
        ensure(m.delivery == null || m.delivery === 'text' || (m.delivery === 'voice' && m.name !== '我' && moods.includes(m.mood)));
      }
      for (const [id, b] of Object.entries(chat.books)) ensure(ids.has(id) && string(b.text, 1200) && typeof b.enabled === 'boolean');
      const omitted = room.omitted[chat.id] ?? [];
      ensure(Array.isArray(omitted) && omitted.every(i => Number.isInteger(i) && chat.messages[i]));
    }
    for (const f of room.facts) {
      ensure(['user','room','role','relation','origin','episode','exchange','story','like'].includes(f.scope) && time(f.time) && string(f.text, 480) && Array.isArray(f.revisions));
      ensure(f.revisions.every(r => string(r.text, 480) && time(r.time)));
      if (f.scope === 'user') ensure(Array.isArray(f.audience) && f.audience.length && f.audience.every(id => ids.has(id)));
      if (!['user','room'].includes(f.scope)) ensure(ids.has(f.owner));
      if (f.other != null) ensure(ids.has(f.other) && f.owner !== f.other);
      if (f.scope === 'origin') ensure(origins.includes(f.category));
      if (f.scope === 'exchange') ensure(stances.includes(f.category) && [-1,0,1].includes(f.effect ?? 0));
      if (f.scope === 'relation') ensure(ids.has(f.other) && stances.includes(f.category));
      if (f.source) ensure(Number.isInteger(f.source.index) && room.chats.find(c => c.id === f.source.chat)?.messages[f.source.index]);
    }
  }
}

function uniqueName(name, taken, max) {
  let candidate = name;
  for (let n = 2; taken.includes(candidate); n++) {
    const suffix = String(n);
    candidate = name.slice(0, max - suffix.length) + suffix;
  }
  return candidate;
}

async function restore(data) {
  validate(data);
  const {room, rooms, conversations, roster, busy} = ctx.state();
  if (busy) throw new Error('请先停止当前回复。');
  const people = [...roster];
  if (data.kind === 'card') {
    if (room.members.length + data.roles.length > 12) throw new Error('房间最多 12 位角色，请先调整成员。');
    const members = [...room.members];
    for (const item of data.roles) {
      const role = {...publicRole(item), id: uid()};
      role.name = uniqueName(role.name, people.map(r => r.name), 12);
      people.push(role);
      members.push(role.id);
    }
    ctx.updateRoom({...room, members}, [], people);
    return;
  }
  // Restore into fresh namespaces. Only identical character definitions may be reused.
  const roleIds = new Map();
  for (const item of data.roles) {
    const role = publicRole(item);
    const same = roster.find(r => JSON.stringify(publicRole(r)) === JSON.stringify(role));
    const id = same?.id ?? uid();
    roleIds.set(item.id, id);
    if (!same) people.push({...role, id});
  }
  const mapId = id => roleIds.get(id);
  const spaces = [...rooms], added = [], writes = [];
  const idsForAccess=new Set(data.roles.map(r=>r.id));
  for (const item of data.rooms) {
    const id = uid();
    const chatIds = new Map(item.chats.map(c => [c.id, uid()]));
    const omitted = {};
    for (const chat of item.chats) {
      const chatId = chatIds.get(chat.id);
      added.push({id: chatId, title: chat.title, roomId: id, ...(chat.manualTitle === true ? {manualTitle: true} : {})});
      const history = chat.messages.map(({name, text, tone, time, roleId, replyTo, delivery, mood, replyIndex, proactive,trigger,batch}) => ({
        name, text, tone: ctx.tones.includes(tone) ? tone : 'me', time, roleId: mapId(roleId), replyTo,
        batch:typeof batch==='string'?batch:undefined,replyIndex, proactive: proactive === true || undefined,
        trigger:proactive && string(trigger,12) ? trigger : undefined,
        ...(delivery === 'voice' ? {delivery, mood} : {})
      }));
      const books = Object.fromEntries(Object.entries(chat.books).map(([key, {text, enabled}]) => [mapId(key), {text, enabled}]));
      writes.push([historyKey(chatId), history], [notebookKey(chatId), books]);
      if (item.omitted[chat.id]) omitted[chatId] = item.omitted[chat.id];
    }
    const facts = item.facts.map(f => ({
      id: uid(), scope: f.scope, time: f.time, text: f.text, owner: mapId(f.owner), other: mapId(f.other),
      category: ['relation','origin','exchange'].includes(f.scope) ? f.category : undefined,
      effect: f.scope === 'exchange' ? f.effect : undefined,
      revisions: f.revisions.map(({text,time,category}) => ({text,time,category: stances.includes(category) ? category : undefined})),
      audience: f.scope === 'user' ? f.audience.map(mapId) : undefined,
      source: f.source && {chat: chatIds.get(f.source.chat), index: f.source.index}
    }));
    spaces.push({id, name: uniqueName(item.name, spaces.map(r => r.name), 30), mode: item.mode, rules: item.rules,
      width:[1,2,3,4,6,8,12].includes(item.width)?item.width:4,
      cap:Number.isSafeInteger(item.cap)&&item.cap>=0&&item.cap<=1e11?item.cap:0,
      joinMode:['now','brief'].includes(item.joinMode)?item.joinMode:'all',
      joinBrief:string(item.joinBrief,600)?item.joinBrief:'',
      styles:Object.fromEntries(item.members.map(id=>[mapId(id),['short','one'].includes(item.styles?.[id])?item.styles[id]:'normal'])),
      kits:(item.kits??[]).slice(0,8).map(k=>{
        ensure(string(k.name,30)&&string(k.rules,2000)&&(!k.owner||idsForAccess.has(k.owner)));
        return {name:k.name,rules:k.rules,owner:mapId(k.owner)||'',enabled:false};
      }),
      access:Object.fromEntries(Object.entries(item.access??{}).map(([key,a])=>{
        ensure(idsForAccess.has(key) && time(a.time) && plain(a.starts) && string(a.brief??'',600));
        return [mapId(key),{time:a.time,brief:a.brief||'',starts:Object.fromEntries(item.chats.map(c=>{
          const start=a.starts[c.id]??0;
          ensure(Number.isInteger(start) && start>=0 && start<=c.messages.length);
          return [chatIds.get(c.id),start];
        }))}];
      })),
      topics:Object.fromEntries(item.chats.map(c=>[chatIds.get(c.id),(item.topics?.[c.id]??[]).filter(t=>Number.isInteger(t.at)&&t.at>=0&&t.at<=c.messages.length).map(t=>({at:t.at,blank:!!t.blank}))])),
      members: item.members.map(mapId), facts, omitted,
      chatProfiles: Object.fromEntries(Object.entries(item.chatProfiles ?? {}).map(([key, p]) => [
        mapId(key), {seen:p.seen, docs:Object.fromEntries(Object.keys(sections).map(k => [k,p.docs[k] ?? '暂无依据']))}
      ])),
      privateNotes: Object.fromEntries(Object.entries(item.privateNotes).map(([key, value]) => [mapId(key), value]))});
  }
  const staged=[];
  try {
    for (const w of writes) if (w[0].startsWith('weizuo.chat') && w[1].length>=320) {
      w[1]=await packHistory(w[1]);
      staged.push(...w[1].pages);
    }
    for (const r of spaces.slice(rooms.length)) for (const [id,p] of Object.entries(r.chatProfiles)) {
      const packed=await packProfile(p);
      if (packed.indexPage) staged.push(packed.indexPage);
      r.chatProfiles[id]=packed;
    }
    if (!await ctx.changeConversation(added[0].id, [...added, ...conversations], undefined, spaces, people, writes)) {
      throw new Error('恢复失败，请检查浏览器存储空间。');
    }
  } catch (error) { retire(staged); throw error; }
}

function preview(data) {
  pending = null;
  $('restore-preview').hidden = true;
  try {
    validate(data);
    pending = data;
    $('restore-detail').textContent = new Date(data.time).toLocaleString('zh-CN') + ' · v' + version + '　' +
      (data.kind === 'card' ? '把角色「' + data.roles.map(r => r.name).join('、') + '」添加到当前房间。' :
        '导入 ' + data.rooms.map(r => '「' + r.name + '」').join('、') + '，共 ' +
        data.rooms.reduce((n, r) => n + r.chats.length, 0) + ' 个会话。恢复为新房间，保留现有数据。') +
      '只导入你信任的文件，角色和群规会影响回复。';
    $('restore-preview').hidden = false;
    status('');
  } catch {
    status('备份格式无效或版本不兼容，未修改现有数据。');
  }
}

function database() {
  return dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(postgres ? 'weizuo-pg-backups' : 'weizuo-local-backups', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('copies', {keyPath: 'time'});
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function snapshots(action, data) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('copies', action === 'list' ? 'readonly' : 'readwrite');
    const store = tx.objectStore('copies');
    if (action === 'clear') store.clear();
    if (action === 'save') {
      store.put(data);
      const keys = store.getAllKeys();
      keys.onsuccess = () => keys.result.slice(0, -3).forEach(k => store.delete(k));
    }
    const list = action === 'list' && store.getAll();
    tx.oncomplete = () => resolve(list && list.result);
    tx.onabort = () => reject(tx.error);
  });
}

const localDB = location.origin === 'http://127.0.0.1:18765';
let pgTimer, saving = false, queued = false;
let revision = localDB ? Number(localStorage.getItem('weizuo.pgRevision')) : 0;
const pgStatus = text => $('pg-status').textContent = text;

async function pgRequest(action, body = {}) {
  const res = await fetch('/db/' + action, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
    redirect:'error', signal:AbortSignal.timeout(20000)
  });
  if (res.status === 409) throw Error('数据库已有其他版本，请先预览。');
  if (res.status === 413) throw Error('备份超过 32 MB，请改用文件导出。');
  if (!res.ok) throw Error('请检查 Docker 和本机数据库服务。');
  return res.json();
}

function showVersion(info) {
  $('pg-load').disabled = !info.revision;
  pgStatus(info.revision ? '最近保存于 ' + new Date(info.saved).toLocaleString('zh-CN') +
    (revision === info.revision ? '' : ' · 数据库有其他版本，请先预览。') : '已连接，暂无备份。');
}

async function saveDatabase(manual) {
  if (saving) { queued = true; return; }
  saving = true;
  $('pg-save').disabled = true;
  try {
    let expected = revision;
    if (manual) {
      const info = await pgRequest('status');
      if (info.revision !== revision && !confirm('数据库版本与本页不同，确定用当前浏览器内容覆盖数据库备份？')) return;
      expected = info.revision;
    }
    const data = capture(false);
    validate(data);
    const info = await pgRequest('save', {revision:expected, data});
    revision = info.revision;
    localStorage.setItem('weizuo.pgRevision', String(revision));
    showVersion(info);
  } catch (e) {
    const message = '数据库保存失败。' + (e.message || '请检查数据。');
    pgStatus(message);
    if (!$('backup').open) ctx.report(message);
  } finally {
    saving = false;
    $('pg-save').disabled = false;
    if (queued) { queued = false; scheduleDatabase(); }
  }
}

function scheduleDatabase() {
  clearTimeout(pgTimer);
  if (localDB && localStorage.getItem('weizuo.pgAuto') === 'on')
    pgTimer = setTimeout(() => saveDatabase(false), 1500);
}

function initDatabase() {
  $('pg-panel').hidden = false;
  $('pg-save').onclick = () => saveDatabase(true);
  $('pg-auto').checked = localStorage.getItem('weizuo.pgAuto') === 'on';
  $('pg-auto').onchange = event => {
    localStorage.setItem('weizuo.pgAuto', event.target.checked ? 'on' : 'off');
    scheduleDatabase();
  };
  $('pg-load').onclick = async () => {
    try {
      const info = await pgRequest('load');
      showVersion(info);
      if (info.data) preview(info.data);
    } catch { pgStatus('数据库读取失败，请检查本机服务。'); }
  };
}

export function scheduleBackup() {
  scheduleDatabase();
  clearTimeout(timer);
  if (localStorage.getItem('weizuo.autoBackup') === 'off') return;
  timer = setTimeout(async () => {
    try {
      await snapshots('save', capture(false));
      if ($('backup').open) renderSnapshots();
    } catch {
      ctx.report('自动快照未能保存，可在侧栏手动导出备份。');
    }
  }, 800);
}

export async function clearSnapshots() {
  clearTimeout(timer);
  try {
    await snapshots('clear');
    if ($('backup').open) renderSnapshots();
  } catch {
    ctx.report('无法清理本机快照，请检查浏览器存储权限。');
  }
}

async function renderSnapshots() {
  try {
    const data = await snapshots('list');
    $('snapshots').replaceChildren(...data.reverse().map(item => {
      const row = ctx.element('div', 'snapshot');
      const open = ctx.element('button', '', '恢复');
      open.onclick = () => preview(item);
      row.append(ctx.element('small', '', new Date(item.time).toLocaleString('zh-CN') + ' · ' + item.rooms.length + ' 个房间'), open);
      return row;
    }));
    $('clear-backups').hidden = !data.length;
  } catch {
    status('此浏览器无法使用自动快照，仍可导出文件。');
  }
}

export function initBackups(context) {
  ctx = context;
  initStore(ctx.state,expandHistory,expandProfile);
  if (localDB) initDatabase();
  $('open-backup').onclick = () => {
    if (localDB) pgRequest('status').then(showVersion).catch(() => pgStatus('数据库连接失败，请检查本机服务。'));
    ctx.sidebar(false);
    $('auto-backup').checked = localStorage.getItem('weizuo.autoBackup') !== 'off';
    $('restore-preview').hidden = true;
    status('');
    renderSnapshots();
    $('backup').showModal();
  };
  $('backup').onclose = () => { pending = null; };
  $('clear-backups').onclick = () => {
    if (confirm('永久清空本机的自动快照？已导出的文件不受影响。')) {
      $('restore-preview').hidden = true;
      pending = null;
      clearSnapshots();
    }
  };
  $('auto-backup').onchange = () => {
    localStorage.setItem('weizuo.autoBackup', $('auto-backup').checked ? 'on' : 'off');
    scheduleBackup();
  };
  for (const key of ['export-all', 'export-room']) {
    $(key).onclick = () => {
      try {
        const single = key === 'export-room';
        const data = capture(single);
        validate(data);
        download(data, single ? ctx.state().room.name : '全部房间');
      } catch {
        status('有记录无法读取，未生成不完整的备份。');
      }
    };
  }
  $('import-file').onclick = () => $('file-in').click();
  $('file-in').onchange = async () => {
    const files = [...$('file-in').files];
    $('file-in').value = '';
    if (!files.length) return;
    pending = null;
    $('restore-preview').hidden = true;
    if (files.reduce((n,f) => n + f.size,0) > 32 * 1024 * 1024) return status('文件超过 32 MB，请分房间导入。');
    try {
      const data = await Promise.all(files.map(async file => JSON.parse(await file.text())));
      if (data.length === 1) return preview(data[0]);
      if (data.some(d => d.kind !== 'card')) return status('多选仅支持角色卡。请单独导入房间备份。');
      data.forEach(validate);
      preview(pack('card', {roles:data.flatMap(d => d.roles.map(role => ({...role,id:uid()})))}));
    } catch {
      status('无法读取，请选择围坐导出的 JSON 文件。');
    }
  };
  $('dismiss-import').onclick = () => { pending = null; $('restore-preview').hidden = true; };
  $('confirm-import').onclick = async () => {
    if (!pending) return;
    $('confirm-import').disabled = true;
    try {
      await restore(pending);
      $('backup').close();
      ctx.report('已导入副本，原有数据已保留。');
    } catch (e) {
      status(e.message || '导入失败，请检查文件和浏览器存储。');
    } finally {
      $('confirm-import').disabled = false;
    }
  };
}
