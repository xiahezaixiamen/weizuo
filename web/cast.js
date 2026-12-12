import {origins, between, feeling, memories, outlook, eventTime} from './life.js?v=20261212-pace';
import {fact, roomHistory} from './library.js?v=20261212-pace';
import {relationships, relationshipHistory, impression} from './relations.js?v=20261212-life';
import {initInitiative, showInitiative} from './initiative.js?v=20261212-pace';
import {rhythm, bondSummary} from './rhythm.js';

const $ = id => document.getElementById(id);
let ctx, el;
const status = text => $('cast-status').textContent = text;
function button(text, fn, cls) {
  const b = el('button', cls, text);
  b.type = 'button';
  b.onclick = fn;
  return b;
}
function persist(facts) {
  const {room, busy} = ctx.state();
  if (busy) { status('请等本轮发言结束后再保存。'); return false; }
  try {
    ctx.updateRoom({...room, facts});
    return true;
  } catch { status('本机存储空间不足，未能保存。'); return false; }
}

export function moodBadge(room, role) {
  const [title, kind] = feeling(room,role.id);
  const mood = el('span','mood ' + kind, title);
  mood.title = role.name + '的心情 · ' + title;
  return mood;
}

function peoplePanel() {
  const {room, roles} = ctx.state();
  $('cast-create').disabled = $('cast-from-chat').disabled = $('cast-import').disabled = roles.length >= 12;
  $('growth').hidden = true;
  $('cast-list').replaceChildren(...roles.map(role => {
    const row = el('div', 'cast-person');
    const details = button('', () => growth(role), 'person-details');
    const title = el('span');
    title.append(el('b','',role.name), el('small','',role.title+' · '+rhythm(role).label));
    details.append(ctx.avatar(role), title, moodBadge(room,role));
    details.title = '查看' + role.name + '的成长记录';
    const edit = button('设定', () => { $('cast').close(); ctx.openRole(role); });
    const duplicate = button('复制', () => { $('cast').close(); ctx.openRole(null, role); });
    duplicate.disabled = roles.length >= 12;
    row.append(details, edit, duplicate);
    return row;
  }));
}

function eventRow(entry, refresh, history) {
  const {roster} = ctx.state();
  const {f,title,other} = entry;
  const name = id => id ? roster.find(r => r.id === id)?.name ?? '原成员' : '我';
  const row = el('article','memory-entry');
  const head = el('div','entry-heading');
  head.append(el('strong','', title + (f.scope === 'story' ? '' : ' · 与' + name(other))), el('time','',new Date(eventTime(f)).toLocaleDateString('zh-CN')));
  row.append(head, el('p','', (f.scope === 'episode' ? '' : name(f.owner) + '　') + f.text));
  if (f.source && history(f.source.chat)[f.source.index]) {
    row.append(button('查看原话',async () => {
      $('cast').close();
      if ($('library').open) $('library').close();
      await ctx.jump(f.source);
    }));
  }
  if (['episode','story'].includes(f.scope)) row.append(button('忘记', () => {
    if (!confirm('移除这条回忆？聊天原文仍会保留。')) return;
    if (persist(ctx.state().room.facts.filter(item => item.id !== f.id))) {
      ctx.clearSnapshots();
      refresh();
    }
  }));
  return row;
}

function growth(role) {
  const {room, conversations, selectedChat, messages} = ctx.state();
  const history = roomHistory(room,conversations,selectedChat,messages);
  const bonds = relationshipHistory(relationships(room,role.id)).map(c => ({
    f:c.fact, other:c.a === role.id ? c.b : c.a, title:(c.from || '初次接话') + ' → ' + c.label
  }));
  const entries = [...memories(room,role.id), ...bonds].sort((a,b) => eventTime(b.f)-eventTime(a.f));
  const list = $('growth-list');
  $('growth').hidden = false;
  $('growth-title').textContent = role.name + '的成长记录';
  list.replaceChildren(el('p','detail',role.background || '可以在角色设定中补充虚构背景。'));
  if (room.privateNotes[role.id]) list.append(el('p','detail','本房间长期记忆　' + room.privateNotes[role.id]));
  const edit = button('管理记忆', () => { $('cast').close(); ctx.openRole(role); });
  const view = button('查看与我的关系', () => setPanel('bonds', role.id, ''));
  list.append(edit,view);
  for (const e of entries) {
    list.append(eventRow(e, () => growth(role), history));
  }
  if (!entries.length) list.append(el('p','detail blank','聊起来以后，这里会留下相识、分歧和日常片段。'));
  $('growth-title').scrollIntoView({block:'start'});
}

function perspectives(a,b) {
  const {room,roles,conversations} = ctx.state();
  const {metrics,origin,count} = outlook(room,a.id,b?.id || '');
  const block = el('section','outlook');
  const title = el('div','outlook-title');
  title.append(ctx.avatar(a),el('strong','', a.name + ' 对 ' + (b?.name || '我')));
  block.append(title,el('small','', (origin?.category || '从零认识') + ' · ' + count + ' 次互动'));
  if (origin?.text) block.append(el('p','detail',origin.text));
  for (const [label,value] of Object.entries(metrics)) {
    const line = el('div','dimension');
    const bar = el('meter');
    bar.max = 100;
    bar.value = value;
    bar.setAttribute('aria-label',label);
    line.append(el('span','',label),bar,el('b','',value));
    block.append(line);
  }
  if (b) {
    const state = bondSummary(room,a.id,b.id);
    if (state) block.append(el('p','detail',state));
    const pair = relationships(room,a.id).find(p => [p.a,p.b].includes(b.id));
    if (pair) {
      const notes = Object.values(impression(pair,b.id,roomHistory(room,conversations)));
      if (notes.length) block.append(el('p','detail','印象　' + notes.join('　')));
    }
  } else {
    const notes = room.facts.filter(f => (f.scope === 'role' && f.owner === a.id) || (f.scope === 'user' && f.audience.includes(a.id)));
    if (notes.length) block.append(el('p','detail','记得你说过　' + notes.at(-1).text));
  }
  return block;
}

function drawPair() {
  const {room,roles,conversations,selectedChat,messages} = ctx.state();
  const a = $('view-role').value, b = $('view-other').value;
  const first = roles.find(r => r.id === a), second = roles.find(r => r.id === b);
  const background = room.facts.find(f => f.scope === 'origin' && between(f,a,b));
  $('origin-kind').value = background?.category || origins[0];
  $('origin-note').value = background?.text || '';
  $('episode').value = '';
  $('dimensions').replaceChildren(perspectives(first,second));
  if (second) $('dimensions').append(perspectives(second,first));
  const list = memories(room,a,b);
  const history = roomHistory(room,conversations,selectedChat,messages);
  $('episodes').replaceChildren(...list.map(e => eventRow(e,drawPair,history)));
  if (!list.length) $('episodes').append(el('p','detail blank','第一次认同、分歧和道歉等经历会出现在这里。'));
}

function choosePeer(peer) {
  const {roles} = ctx.state();
  const others = roles.filter(r => r.id !== $('view-role').value);
  $('view-other').replaceChildren(new Option('我',''), ...others.map(r => new Option(r.name,r.id)));
  if (others.some(r => r.id === peer)) $('view-other').value = peer;
  $('origin-editor').open = false;
  status('');
  drawPair();
}

function feed() {
  const {room,roles}=ctx.state(), list=$('social-list');
  const name=id=>roles.find(r=>r.id===id)?.name;
  const pairs=relationships(room);
  const close=(a,b)=>pairs.some(p=>[p.a,p.b].includes(a)&&[p.a,p.b].includes(b)&&p.events.length>=3);
  const circles=[];
  for (const [i,a] of roles.entries()) for (const [j,b] of roles.entries()) {
    if (j<=i || !close(a.id,b.id)) continue;
    for (const c of roles.slice(j+1)) if (close(a.id,c.id) && close(b.id,c.id)) circles.push([a,b,c].map(r=>r.name).join('、'));
  }
  list.replaceChildren();
  if (circles.length) list.append(el('p','detail','经常互相接话的三人组　'+circles.slice(0,4).join(' / ')));
  const entries=relationshipHistory(pairs).sort((a,b)=>eventTime(b.fact)-eventTime(a.fact));
  for (const e of entries.slice(0,20)) {
    const line=el('article');
    line.append(el('span','',new Date(eventTime(e.fact)).toLocaleDateString('zh-CN')+'　'+name(e.a)+'与'+name(e.b)+' · '+(e.from || '第一次接话')+' → '+e.label),
      button('看关系',()=>{ $('social-feed').open=false; setPanel('bonds',e.a,e.b); }));
    list.append(line);
  }
  if (!entries.length) list.append(el('p','detail','成员之间第一次接话后，这里会显示关系变化。'));
}

function setPanel(panel, a, b) {
  const {roles} = ctx.state();
  for (const tab of $('cast-tabs').children) {
    const on = tab.dataset.panel === panel;
    tab.setAttribute('aria-pressed',String(on));
    $('cast-' + tab.dataset.panel).hidden = !on;
  }
  status('');
  if (panel === 'people') peoplePanel();
  if (panel === 'bonds') {
    feed();
    $('view-role').replaceChildren(...roles.map(r => new Option(r.name,r.id)));
    if (a) $('view-role').value = a;
    choosePeer(b);
  }
  if (panel === 'idle') showInitiative();
  $('cast').scrollTop = 0;
}

function open(panel, a, b) {
  ctx.sidebar(false);
  setPanel(panel,a,b);
  $('cast').showModal();
}
export function openPair(a,b) { open('bonds',a,b); }

export function initCast(context) {
  ctx = context;
  el = context.element;
  initInitiative(ctx);
  $('open-cast').onclick = () => open('people');
  $('open-dimensions').onclick = () => openPair($('filter-member').value,'');
  $('cast-create').onclick = () => { $('cast').close(); ctx.openRole(); };
  $('cast-from-chat').onclick = () => { $('cast').close(); ctx.openRole(); $('open-archive').click(); };
  $('cast-import').onclick = () => { $('cast').close(); $('open-backup').click(); $('file-in').click(); };
  for (const tab of $('cast-tabs').children) tab.onclick = () => setPanel(tab.dataset.panel);
  $('view-role').onchange = () => choosePeer($('view-other').value);
  $('view-other').onchange = () => { status(''); drawPair(); };
  $('origin-kind').replaceChildren(...origins.map(kind => new Option(kind,kind)));
  $('origin-form').onsubmit = e => {
    e.preventDefault();
    const a = $('view-role').value, b = $('view-other').value;
    const kind = $('origin-kind').value, note = $('origin-note').value.trim();
    const facts = ctx.state().room.facts.filter(f => !(f.scope === 'origin' && between(f,a,b)));
    if (note || kind !== origins[0]) facts.push(fact('origin',note,a,undefined,b || undefined,kind));
    if (persist(facts)) { drawPair(); $('origin-editor').open = false; status('已更新两人的相识背景。'); }
  };
  $('episode-form').onsubmit = e => {
    e.preventDefault();
    const text = $('episode').value.trim();
    if (!text) return;
    const item = fact('episode',text,$('view-role').value,undefined,$('view-other').value || undefined);
    if (persist([...ctx.state().room.facts,item])) { drawPair(); status('已记住这段往事。'); }
  };
}
