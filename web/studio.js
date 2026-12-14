import {fact, modes, newRoom, read, historyKey, revise, roomHistory, stances, traits} from './library.js?v=20261212-pace';
import {relationships, relationshipHistory, impression, disputeFor} from './relations.js?v=20261212-life';
import {editSound, soundValues} from './voice.js?v=20261212-pace';
import {editPortrait, portraitValues} from './portraits.js';

const $ = id => document.getElementById(id);
let ctx, el, editingRoom, editingFact;
let scope = 'room';
let selectedPair = '';
const historyPageSize = 30;
let historyLimit = historyPageSize;
let historyTarget;
const presets = {
  日常客厅: ['natural', '轻松聊天，先接住当下的感受。', ['tang', 'yu', 'he']],
  创业会议室: ['discuss', '围绕用户、成本和执行难点讨论。有人提出方案时，给出可以验证的小实验。', ['xu', 'zhou', 'jiang']],
  思维实验室: ['discuss', '先澄清前提，再用例子和反例检验彼此的观点，保留真实的分歧。', ['he', 'zhou', 'tang']],
  自习室: ['single', '先了解学习目标，给一条提示或一个例子，留时间让我独立思考。', ['jiang', 'xu']]
};
const hints = {
  room: '所有房间成员都可读取。把定下来的事留在这里，换个会话也能接着聊。',
  user: '每条信息只发给你勾选的角色。在公开群聊中，成员仍可能引用它。',
  role: '每位角色只能看到自己的摘记。自动摘录取自你说过的原话。',
  relation: '线越粗，接话越多。点头像筛选成员，点下方的两人组合查看彼此印象和分歧。'
};
function button(text, click, cls = '') {
  const item = el('button', cls, text);
  item.type = 'button';
  item.onclick = click;
  return item;
}
function checkList(id, people, selected) {
  $(id).replaceChildren(...people.map(role => {
    const label = el('label', 'check');
    const box = el('input');
    box.type = 'checkbox';
    box.value = role.id;
    box.checked = selected.includes(role.id);
    label.append(ctx.avatar(role), el('span', '', role.name), box);
    label.title = role.title;
    return label;
  }));
}
function checked(id) {
  return [...$(id).querySelectorAll(':checked')].map(input => input.value);
}
function roleOptions(select, people, start = []) {
  select.replaceChildren(...start, ...people.map(r => new Option(r.name, r.id)));
}
function working() {
  return ctx.state().busy;
}

export function renderStudio() {
  const {room} = ctx.state();
  $('room-name').textContent = room.name;
  $('compact-room').textContent = room.name;
  document.title = '围坐 · ' + room.name;
  $('open-rooms').disabled = false;
  $('open-cast').disabled = false;
  $('open-rooms').title = room.name + ' · ' + modes[room.mode] + '，点击管理房间';
  $('conversation-heading').textContent = '最近会话';
  $('empty').querySelector('p').textContent = room.mode === 'single' ? '这里默认由一位成员回应，也可以点名或发起讨论。'
    : room.mode === 'discuss' ? '这里会深入讨论，你随时可以插话。' : '大家会接着彼此的话聊，你随时可以插话。';
}

function listRooms() {
  const {rooms, room, conversations} = ctx.state();
  $('room-list').replaceChildren(...rooms.map(r => {
    const row = el('div', 'room-row');
    const chats = conversations.filter(c => c.roomId === r.id);
    const open = button('', async () => {
      $('rooms-dialog').close();
      if (room.id !== r.id) await ctx.changeConversation(chats[0].id);
    });
    open.append(el('strong', '', r.name), el('small', '', r.members.length + ' 人 · ' + chats.length + ' 个会话 · ' + modes[r.mode]));
    if (room.id === r.id) open.setAttribute('aria-current', 'true');
    const edit = button('设置', () => editRoom(r));
    edit.setAttribute('aria-label', '设置房间 ' + r.name);
    row.append(open, edit);
    return row;
  }));
  $('rooms-dialog').showModal();
}

function editRoom(current) {
  const {roster, room, rooms} = ctx.state();
  editingRoom = current;
  $('room-title').textContent = current ? '房间设置' : '新建房间';
  $('room-preset').value = '';
  $('space-name').value = current?.name ?? '';
  $('space-mode').value = current?.mode ?? 'natural';
  $('space-rules').value = current?.rules ?? '';
  $('delete-room').hidden = !current || rooms.length === 1;
  $('room-error').textContent = '';
  checkList('space-members', roster, (current ?? room).members);
  $('newcomer-label').hidden=!current;
  $('join-view').value='inherit';
  $('join-brief').value='';
  $('join-brief').hidden=true;
  $('join-view').onchange=()=>{ $('join-brief').hidden=$('join-view').value!=='brief'; };
  $('room-editor').showModal();
}

async function saveRoom(event) {
  event.preventDefault();
  const {rooms, roster, conversations} = ctx.state();
  const name = $('space-name').value.trim();
  const members = checked('space-members');
  const fail = text => $('room-error').textContent = text;
  if (working()) return fail('请先停止当前回复，再修改房间。');
  if (!name || rooms.some(r => r.id !== editingRoom?.id && r.name === name)) return fail('请填写未使用的房间名。');
  if (!members.length || members.length > 12) return fail('请选择 1 到 12 位成员。');
  if (new Set(roster.filter(r => members.includes(r.id)).map(r => r.name)).size !== members.length) return fail('同一房间内不能选择重名成员。');
  const updated = {...(editingRoom ?? newRoom(name, members)), name, members, rules: $('space-rules').value.trim(), mode: $('space-mode').value};
  try {
    if (editingRoom) {
      if ($('join-view').value==='brief' && !$('join-brief').value.trim()) return fail('请填写给新成员的背景。');
      ctx.updateRoom(updated,[],roster,{mode:$('join-view').value,brief:$('join-brief').value.trim()});
    }
    else {
      const chat = ctx.newConversation(updated.id);
      if (!await ctx.changeConversation(chat.id, [chat, ...conversations], undefined, [...rooms, updated])) return fail('保存失败，请检查本地存储空间。');
    }
    $('room-editor').close();
    $('rooms-dialog').close();
  } catch {
    fail('保存失败，请检查浏览器存储空间。');
  }
}

function setScope(value) {
  scope = value;
  selectedPair = '';
  const {roles, room} = ctx.state();
  $('library-title').textContent = room.name + ' · 记忆宫殿';
  $('scope-note').textContent = hints[scope];
  $('search-facts').value = '';
  $('new-fact').hidden = value === 'relation';
  $('open-bond-history').hidden = $('graph-controls').hidden = value !== 'relation';
  $('mine-graph').setAttribute('aria-pressed','false');
  $('filter-member').hidden = value === 'room';
  $('library-error').textContent = '';
  roleOptions($('filter-member'), roles, [new Option('全部成员', '')]);
  for (const option of $('scopes').children) option.setAttribute('aria-pressed', String(option.dataset.scope === value));
  renderFacts();
}

function drawGraph(roles, pairs) {
  const root = $('network');
  root.hidden = scope !== 'relation';
  root.replaceChildren();
  if (root.hidden) return;
  const mine = $('mine-graph').getAttribute('aria-pressed') === 'true';
  if (mine) {
    const {room} = ctx.state();
    const exchanges = room.facts.filter(f => f.scope === 'exchange' || (f.scope === 'like' && !f.other));
    pairs = roles.map(r => ({a:r.id, b:'', kind:'neutral', events:exchanges.filter(f => f.owner === r.id)}))
      .filter(p => p.events.length);
  }
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 360 240');
  svg.setAttribute('preserveAspectRatio', 'none');
  root.classList.toggle('small-group', roles.length <= 2);
  const crowded = roles.length >= 8;
  root.classList.toggle('crowded', crowded);
  svg.setAttribute('aria-hidden', 'true');
  root.append(svg);
  const positions = new Map();
  roles.forEach((role, i) => {
    const a = i * 2 * Math.PI / roles.length - Math.PI / 2;
    const point = roles.length <= 2 ? [roles.length === 1 ? (mine ? 75 : 180) : 75 + 210 * i, 120]
      : [180 + 139 * Math.cos(a), 120 + (crowded ? 96 : 86) * Math.sin(a)];
    positions.set(role.id, point);
  });
  const filter = $('filter-member');
  const dense = !selectedPair && !filter.value && pairs.length > 12;
  $('scope-note').textContent = dense ? '连线显示最近互动的 12 组。点头像查看这位成员的全部往来，或从下方选择两人。' : hints.relation;
  if (mine) {
    positions.set('',[roles.length === 1 ? 285 : 180,120]);
    roles = [...roles,{id:'',name:'我'}];
    $('scope-note').textContent = '连线表示成员和你的互动次数。点角色头像，查看对方眼中的你。';
  }
  for (const {a, b, key, kind, events} of dense ? pairs.slice(0, 12) : pairs) {
    if (!positions.has(a) || !positions.has(b)) continue;
    const edge = document.createElementNS(ns, 'line');
    const [x1, y1] = positions.get(a);
    const [x2, y2] = positions.get(b);
    const show = selectedPair ? key === selectedPair : !filter.value || filter.value === a || filter.value === b;
    if (!mine && !show) continue;
    for (const [attr, value] of Object.entries({x1, y1, x2, y2, 'stroke-width': Math.min(7, 1 + Math.sqrt(events.length))})) edge.setAttribute(attr, value);
    edge.setAttribute('vector-effect', 'non-scaling-stroke');
    edge.setAttribute('class', kind);
    svg.append(edge);
  }
  for (const r of roles) {
    const [x, y] = positions.get(r.id);
    const node = button('', () => {
      if (mine) return ctx.openPair(r.id,'');
      selectedPair = '';
      filter.value = filter.value === r.id ? '' : r.id;
      renderFacts();
    });
    if (mine && !r.id) {
      node.disabled = true;
      node.className = 'graph-me';
    } else if (mine) node.setAttribute('aria-haspopup','dialog');
    else node.setAttribute('aria-pressed', String(filter.value === r.id));
    node.style.left = (x / 3.6) + '%';
    node.style.top = (y / 2.4) + '%';
    node.append(ctx.avatar(r), el('span', '', r.name));
    node.title = r.name;
    root.append(node);
  }
}

function portraitsOf(a, b) {
  const portraits = el('span', 'bond-portraits');
  portraits.append(ctx.avatar(a), ctx.avatar(b));
  return portraits;
}

function drawBonds(room, roles, pairs, selected, conversations) {
  const root = $('bonds');
  const list = $('bond-list');
  const detail = $('bond-detail');
  list.replaceChildren();
  detail.replaceChildren();
  root.hidden = scope !== 'relation' || !pairs.length;
  if (root.hidden) return;
  const choices = pairs.filter(p => !selected || p.a === selected || p.b === selected);
  const current = choices.find(p => p.key === selectedPair);
  const member = id => roles.find(r => r.id === id);
  detail.hidden = !current;
  if (!choices.length) {
    list.append(el('p', 'detail', '还没有和在场成员直接接过话。'));
    return;
  }
  for (const pair of current ? [current] : choices) {
    const a = member(pair.a), b = member(pair.b);
    const row = button('', () => {
      selectedPair = current ? '' : pair.key;
      $('search-facts').value = '';
      renderFacts();
      const buttons = [...list.querySelectorAll('button')];
      buttons.find(b => b.value === pair.key)?.focus({preventScroll: true});
    }, 'bond ' + pair.kind);
    row.value = pair.key;
    row.setAttribute('aria-pressed', String(!!current));
    const names = a.name + ' · ' + b.name;
    row.title = current ? '查看其他组合' : '查看' + names + '的相处记录';
    const label = el('strong');
    label.append(el('span', '', a.name), ' · ', el('span', '', b.name));
    row.append(portraitsOf(a, b), label, el('span', 'bond-label', pair.label),
      el('small', '', pair.events.length + ' 次'), el('span', 'bond-arrow', current ? '收起' : '详情'));
    list.append(row);
  }
  if (!current) return;
  const {recent, support, opposed} = current;
  const history = roomHistory(room, conversations);
  detail.append(el('p', 'bond-counts', '最近 ' + recent.length + ' 次 · 认同或补充 ' + support + ' 次 · 质疑 ' + opposed + ' 次'));
  const add = (label, text) => {
    const line = el('p');
    line.append(el('b', '', label), document.createTextNode(text));
    detail.append(line);
  };
  for (const id of [current.a, current.b]) {
    const {接话, 自述, 偏好, 习惯} = impression(current, id, history);
    const quotes = [自述, 偏好, 习惯].filter(Boolean).map(s => '「' + s + '」');
    if (接话 || quotes.length) add(member(id).name, [接话, ...quotes].filter(Boolean).join(' '));
  }
  const dispute = disputeFor(current);
  if (dispute) add('上次分歧', member(dispute.owner).name + '说「' + dispute.text + '」');
  if (detail.children.length === 1) detail.append(el('p', '', '更多交流后，这里会显示双方的接话习惯和主动提过的偏好。'));
  detail.append(button('查看两人的历程', openBondHistory));
  detail.append(button('双方印象与往事', () => ctx.openPair(current.a, current.b)));
}

function openBondHistory() {
  resetHistory($('filter-member').value, selectedPair);
  $('bond-history').showModal();
}

function resetHistory(member, pair, target) {
  historyLimit = historyPageSize;
  historyTarget = target;
  drawHistory(member, pair);
  $('history-scroll').scrollTop = 0;
}

function drawHistory(member = $('history-member').value, pair = $('history-pair').value) {
  const {room, roster, conversations, selectedChat, messages} = ctx.state();
  // Departed members are still part of this room's past, never its active graph.
  const people = new Map(roster.map(r => [r.id, r]));
  const pairs = relationships({...room, members: [...people.keys()]});
  const involved = new Set(pairs.flatMap(p => [p.a, p.b]));
  const present = new Set(room.members);
  const name = id => people.get(id).name + (present.has(id) ? '' : '（已离开）');
  const names = p => name(p.a) + ' · ' + name(p.b);
  const members = roster.filter(r => present.has(r.id) || involved.has(r.id));
  const filter = $('history-member'), combo = $('history-pair');
  filter.replaceChildren(new Option('全部成员', ''), ...members.map(r => new Option(name(r.id), r.id)));
  filter.value = member;
  const choices = pairs.filter(p => !member || p.a === member || p.b === member);
  combo.replaceChildren(new Option('全部组合', ''), ...choices.map(p => new Option(names(p), p.key)));
  const current = choices.find(p => p.key === pair);
  if (current) combo.value = current.key;
  const visible = current ? [current] : choices;
  const changes = relationshipHistory(visible);
  if (historyTarget) {
    const position = changes.findIndex(c => c.fact.id === historyTarget) + 1;
    historyLimit = Math.max(historyLimit, Math.ceil(position / historyPageSize) * historyPageSize);
  }
  $('history-summary').textContent = room.name + ' · ' + visible.length + ' 组成员 · ' + changes.length + ' 条记录';
  const list = $('history-list');
  list.replaceChildren();
  if (!changes.length) list.append(el('p', 'detail blank', member ? '这位成员还没有与其他人直接接话。' : '成员之间第一次接话后，历程就会从这里开始。'));
  const history = roomHistory(room, conversations, selectedChat, messages);
  let day = '';
  for (const change of changes.slice(0, historyLimit)) {
    const {a, b, from, label, kind, count, support, opposed, fact: f} = change;
    const date = new Date(change.time);
    const stamp = date.toLocaleDateString('zh-CN', {year: 'numeric', month: 'long', day: 'numeric'});
    if (stamp !== day) {
      day = stamp;
      list.append(el('h3', 'history-date', day));
    }
    const row = el('article', 'milestone ' + kind);
    const head = el('div', 'history-head');
    const time = el('time', '', date.toLocaleTimeString('zh-CN', {hour: '2-digit', minute: '2-digit', hour12: false}));
    head.append(el('strong', '', names(change)), time);
    const transition = el('div', 'history-change');
    transition.append(from || '初次接话', el('span', '', '→'), el('span', 'bond-label', label));
    if (historyTarget && f.id === historyTarget) {
      row.classList.add('highlighted');
      transition.append(el('span', 'history-marker', '本次变化'));
    }
    const quote = el('p', 'history-quote');
    quote.append(el('b', '', people.get(f.owner).name + ' · ' + f.category + (f.revisions?.length ? '（已更正）' : '')), f.text);
    const foot = el('div', 'history-evidence');
    const evidence = [support && support + ' 次认同或补充', opposed && opposed + ' 次质疑'].filter(Boolean);
    foot.append(el('span', '', from ? '近 ' + count + ' 次中，' + (evidence.join('，') || '均为交流或修正') : '两人第一次直接对话'));
    const source = f.source;
    const original = source && history(source.chat)[source.index];
    if (original && (!original.roleId || original.roleId === f.owner)) {
      const jump = button('查看原话', async () => {
        $('bond-history').close();
        if ($('library').open) $('library').close();
        await ctx.jump(source);
      });
      jump.title = conversations.find(c => c.id === source.chat)?.title ?? '';
      foot.append(jump);
    } else foot.append(el('span', '', '暂无原话'));
    row.append(portraitsOf(people.get(a), people.get(b)), head, transition, quote, foot);
    list.append(row);
  }
  $('history-more').hidden = changes.length <= historyLimit;
}

function bondNotice({key, fact, from, label, kind}, a, b) {
  const row = el('div', 'bond-update');
  const notice = button('', () => {
    resetHistory('', key, fact.id);
    $('bond-history').showModal();
    $('history-list').querySelector('.highlighted')?.scrollIntoView({block: 'center'});
  }, 'bond-notice ' + kind);
  notice.setAttribute('aria-haspopup', 'dialog');
  notice.title = '查看' + a.name + '和' + b.name + '的关系历程';
  notice.setAttribute('aria-label', a.name + '和' + b.name + '从「' + from + '」变为「' + label + '」，查看关系历程');
  const names = el('span', 'notice-names');
  names.append(el('span', '', a.name), '和', el('span', '', b.name));
  notice.append(portraitsOf(a, b), names, el('span', '', from), '→', el('span', 'bond-label', label), ctx.graphic('chevron'));
  row.append(notice);
  return row;
}

// Keep notices inside the source article. Message indexes, unread counts and
// the model's conversation stay unchanged. Live replies only need one check.
export function renderBondNotices(added) {
  const {room, roster, selectedChat, messages} = ctx.state();
  if (!messages.length) return;
  const root = $('messages');
  const follow = ctx.atBottom();
  if (!added) root.querySelectorAll('.bond-update').forEach(node => node.remove());
  const people = new Map(roster.map(r => [r.id, r]));
  const members = added ? [added.owner, added.other] : [...people.keys()];
  const pairs = relationships({...room, members});
  const changes = relationshipHistory(pairs, f => f.source?.chat === selectedChat && (!added || f === added));
  for (const change of changes) {
    const {from, a, b, fact} = change;
    if (!from || !people.has(a) || !people.has(b)) continue;
    const index = fact.source.index;
    const message = messages[index];
    if (!message || message.name === '我' || (message.roleId && message.roleId !== fact.owner)) continue;
    const item = root.children[index];
    if (!item || item.querySelector('.bond-update')) continue;
    item.append(bondNotice(change, people.get(a), people.get(b)));
  }
  if (follow) ctx.scrollDown();
}

export function refreshRelations(added) {
  if (added) renderBondNotices(added);
  if ($('library').open && scope === 'relation') renderFacts();
  if ($('bond-history').open) drawHistory();
}

function renderFacts() {
  const {room, roster, roles, conversations} = ctx.state();
  const selected = $('filter-member').value;
  const name = id => roster.find(r => r.id === id)?.name ?? '原成员';
  const query = $('search-facts').value.trim().toLowerCase();
  const all = room.facts.filter(f => f.scope === scope);
  const histories = new Map();
  const pairs = scope === 'relation' ? relationships(room) : [];
  const pair = pairs.find(p => p.key === selectedPair);
  if (!pair) selectedPair = '';
  drawGraph(roles, pairs);
  drawBonds(room, roles, pairs, selected, conversations);
  const mine = scope === 'relation' && $('mine-graph').getAttribute('aria-pressed') === 'true';
  $('facts').hidden = $('search-facts').parentNode.hidden = mine;
  if (mine) { $('bonds').hidden = true; return; }
  const rows = (pair ? pair.events : all).filter(f => (!selected || [f.owner, f.other, ...f.audience ?? []].includes(selected))
    && (f.text + (f.category ?? '')).toLowerCase().includes(query)).reverse().map(f => {
    const row = el('article', 'fact');
    const title = f.scope === 'relation' ? name(f.owner) + ' → ' + name(f.other) + ' · ' + f.category :
      f.scope === 'user' ? '授权给 ' + f.audience.map(name).join('、') : f.owner ? name(f.owner) : '房间共识';
    row.append(el('small', '', title + '　' + new Date(f.time).toLocaleDateString('zh-CN')), el('p', '', f.text));
    const actions = el('div', 'fact-actions');
    const source = el('details');
    source.append(el('summary', '', '来源与更正记录'));
    const chat = conversations.find(c => c.id === f.source?.chat && c.roomId === room.id);
    if (chat) {
      if (!histories.has(chat.id)) histories.set(chat.id, read(historyKey(chat.id), []));
      const original = histories.get(chat.id)[f.source.index];
      if (original) {
        source.append(el('p', 'detail', original.name + ' · ' + new Date(original.time).toLocaleString('zh-CN') + '　' + original.text));
        source.append(button('查看原话 · ' + chat.title, async () => {
          $('library').close();
          await ctx.jump(f.source);
        }));
      }
    } else source.append(el('p', 'detail', '手动添加'));
    for (const old of f.revisions) source.append(el('p', 'detail', new Date(old.time).toLocaleDateString('zh-CN') + '　' + (old.category ?? '') + ' ' + old.text));
    actions.append(button('更正', () => editFact(f)), button('忘记', () => {
      if (working()) return $('library-error').textContent = '请先停止回复，再忘记记忆。';
      if (!confirm(f.scope === 'relation' ? '从关系网和后续关系召回中移除这次互动？原聊天仍会保留。' :
        '忘记这条记忆和旧版本？含这段原话的旧消息、重复摘记将退出本房间的模型上下文。原聊天和日志仍保留，本机自动快照将清空。')) return;
      try {
        const {updated, writes} = revise(ctx.state().room, f, null, ctx.state().conversations);
        ctx.updateRoom(updated, writes);
        ctx.clearSnapshots();
        renderFacts();
      } catch {
        $('library-error').textContent = '记忆未能更新，请检查本机存储。';
      }
    }));
    row.append(source, actions);
    return row;
  });
  $('facts').replaceChildren(...(rows.length ? rows : [el('p', 'detail blank', query || selected ? '没有匹配的记录。' :
    scope === 'relation' ? '成员互相接话后，这里会出现他们的互动。' : '还没有记忆。可以手动添加，也可以从群消息中收藏。')]));
}

function editFact(f, pinned) {
  const {roles} = ctx.state();
  editingFact = f;
  $('fact-title').textContent = f ? '更正记忆' : pinned ? '收藏为房间共识' : '添加记忆';
  $('fact-text').value = f?.text ?? pinned?.text.slice(0, 480) ?? '';
  $('fact-error').textContent = '';
  $('fact-owner-wrap').hidden = scope !== 'role';
  roleOptions($('fact-owner'), roles);
  $('fact-owner').value = f?.owner || $('filter-member').value || roles[0].id;
  $('audience-wrap').hidden = scope !== 'user';
  checkList('audience', roles, f?.audience ?? []);
  $('fact-category-wrap').hidden = scope !== 'relation';
  $('fact-category').replaceChildren(...stances.map(s => new Option(s, s)));
  $('fact-category').value = f?.category ?? stances.at(-1);
  $('edit-note').textContent = scope === 'relation' ? '更正只影响互动记录，不改写原消息。' : f ?
    '新说法将替代旧记忆。含旧原话的历史消息和重复摘记会退出本房间的模型上下文。' : hints[scope];
  $('fact-form').onsubmit = event => saveFact(event, pinned?.source);
  $('fact-editor').showModal();
}

function saveFact(event, source) {
  event.preventDefault();
  const {room, conversations} = ctx.state();
  const fail = text => $('fact-error').textContent = text;
  if (working()) return fail('请等本次回复结束后再保存。');
  const text = $('fact-text').value.trim();
  if (!text) return fail('请填写记忆。');
  const value = {text};
  if (scope === 'role') value.owner = $('fact-owner').value;
  if (scope === 'role' && !value.owner) return fail('请选择当前房间中的成员。');
  if (scope === 'user') {
    value.audience = checked('audience');
    if (!value.audience.length) return fail('请指定至少一位可读取的成员。');
  }
  if (scope === 'relation') value.category = $('fact-category').value;
  try {
    if (editingFact) {
      const {updated, writes} = revise(room, editingFact, value, conversations);
      ctx.updateRoom(updated, writes);
    } else {
      ctx.updateRoom({...room, facts: [...room.facts, {...fact(scope, text, value.owner, source), ...value}]});
    }
    $('fact-editor').close();
    if ($('library').open) renderFacts();
    else ctx.report('已收藏到本房间的记忆宫殿。');
  } catch {
    fail('记忆未保存，请检查浏览器存储空间。');
  }
}

export function pinMessage(message, index) {
  scope = 'room';
  editFact(null, {text: message.text, source: {chat: ctx.state().selectedChat, index}});
}

export function roleControls(role) {
  $('role-routine').open=false;
  $('routine-start').value=role?.routine?.start ?? '08:00';
  $('routine-end').value=role?.routine?.end ?? '23:00';
  $('routine-busy').checked=!!role?.routine?.busy;
  $('routine-off').checked=!!role?.routine?.off;
  $('role-extra').open = false;
  $('export-card').hidden = !role;
  $('nickname').value = role?.nickname ?? '';
  editPortrait(ctx, role);
  $('traits').replaceChildren(...Object.entries(traits).map(([key, title]) => {
    const label = el('label', '', title);
    const slider = el('input');
    slider.type = 'range';
    slider.id = 'trait-' + key;
    slider.value = role?.traits?.[key] ?? 50;
    const value = el('output', '', slider.value);
    slider.oninput = () => value.textContent = slider.value;
    label.append(slider, value);
    return label;
  }));
  editSound(role);
}

export function roleValues() {
  return {...portraitValues(), nickname: $('nickname').value.trim(), ...soundValues(),
    routine:{start:$('routine-start').value,end:$('routine-end').value,busy:$('routine-busy').checked,off:$('routine-off').checked},
    traits: Object.fromEntries(Object.keys(traits).map(k => [k, Number($('trait-' + k).value)]))};
}

export function initStudio(context) {
  ctx = context;
  el = ctx.element;
  $('open-rooms').onclick = () => { ctx.sidebar(false); listRooms(); };
  $('cast-members').onclick = () => { $('cast').close(); editRoom(ctx.state().room); };
  $('mine-graph').onclick = () => {
    const btn = $('mine-graph');
    btn.setAttribute('aria-pressed',String(btn.getAttribute('aria-pressed') !== 'true'));
    renderFacts();
  };
  $('create-room').onclick = () => editRoom();
  $('room-form').onsubmit = saveRoom;
  $('room-preset').onchange = () => {
    const name = $('room-preset').value;
    if (!name) return;
    const [mode, rules, ids] = presets[name];
    $('space-name').value = name;
    $('space-mode').value = mode;
    $('space-rules').value = rules;
    checkList('space-members', ctx.state().roster, ids);
  };
  $('delete-room').onclick = async () => {
    if (working()) return $('room-error').textContent = '请先停止当前回复。';
    if (!confirm('永久删除「' + editingRoom.name + '」及其中的会话、记忆和日志？本机自动快照也会清空。')) return;
    if (await ctx.removeRoom(editingRoom.id)) {
      $('room-editor').close();
      $('rooms-dialog').close();
    } else $('room-error').textContent = '删除失败，请检查存储空间。';
  };
  $('open-library').onclick = () => {
    setScope('room');
    $('library').showModal();
  };
  for (const option of $('scopes').children) option.onclick = () => setScope(option.dataset.scope);
  $('new-fact').onclick = () => editFact();
  $('filter-member').onchange = () => { selectedPair = ''; renderFacts(); };
  $('open-bond-history').onclick = openBondHistory;
  $('history-member').onchange = () => resetHistory($('history-member').value, '');
  $('history-pair').onchange = () => resetHistory($('history-member').value, $('history-pair').value);
  $('history-more').onclick = () => { historyLimit += historyPageSize; drawHistory(); };
  $('bond-history').onclose = () => $('history-list').replaceChildren();
  $('search-facts').oninput = renderFacts;
}
