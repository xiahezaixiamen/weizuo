import {fact, modes, newRoom, read, historyKey, revise, stances, traits} from './library.js';
import {editSound, soundValues} from './voice.js?v=20261212-meter';

const $ = id => document.getElementById(id);
let ctx, el, editingRoom, editingFact, tone;
let scope = 'room';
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
  relation: '线条表示实际接话，越粗表示互动越多。选择头像查看记录。互动标签由模型给出，可以更正。'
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
    label.append(ctx.avatar(role.name, role.tone), el('span', '', role.name), box);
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
    if (editingRoom) ctx.updateRoom(updated);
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
  const {roles, room} = ctx.state();
  $('library-title').textContent = room.name + ' · 记忆宫殿';
  $('scope-note').textContent = hints[scope];
  $('search-facts').value = '';
  $('new-fact').hidden = value === 'relation';
  $('filter-member').hidden = value === 'room';
  $('library-error').textContent = '';
  roleOptions($('filter-member'), roles, [new Option('全部成员', '')]);
  for (const option of $('scopes').children) option.setAttribute('aria-pressed', String(option.dataset.scope === value));
  renderFacts();
}

function drawGraph(roles, events) {
  const root = $('network');
  root.hidden = scope !== 'relation';
  root.replaceChildren();
  if (root.hidden) return;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 360 240');
  svg.setAttribute('aria-hidden', 'true');
  root.append(svg);
  const positions = new Map();
  roles.forEach((role, i) => {
    const a = i * 2 * Math.PI / roles.length - Math.PI / 2;
    positions.set(role.id, [180 + 139 * Math.cos(a), 120 + 90 * Math.sin(a)]);
  });
  const pairs = new Map();
  for (const f of events) {
    if (!positions.has(f.owner) || !positions.has(f.other)) continue;
    const key = [f.owner, f.other].sort().join('/');
    const pair = pairs.get(key) ?? {a: f.owner, b: f.other, count: 0};
    pair.count++;
    pairs.set(key, pair);
  }
  const filter = $('filter-member');
  for (const {a, b, count} of pairs.values()) {
    const edge = document.createElementNS(ns, 'line');
    const [x1, y1] = positions.get(a);
    const [x2, y2] = positions.get(b);
    for (const [attr, value] of Object.entries({x1, y1, x2, y2, 'stroke-width': Math.min(7, 1 + Math.sqrt(count))})) edge.setAttribute(attr, value);
    edge.setAttribute('stroke', !filter.value || filter.value === a || filter.value === b ? '#9691eb' : '#e0dfed');
    svg.append(edge);
  }
  for (const r of roles) {
    const [x, y] = positions.get(r.id);
    const node = button('', () => {
      filter.value = filter.value === r.id ? '' : r.id;
      renderFacts();
    });
    node.setAttribute('aria-pressed', String(filter.value === r.id));
    node.style.left = (x / 3.6) + '%';
    node.style.top = (y / 2.4) + '%';
    node.append(ctx.avatar(r.name, r.tone), el('span', '', r.name));
    node.title = r.name;
    root.append(node);
  }
}

function renderFacts() {
  const {room, roster, roles, conversations} = ctx.state();
  const selected = $('filter-member').value;
  const name = id => roster.find(r => r.id === id)?.name ?? '原成员';
  const query = $('search-facts').value.trim().toLowerCase();
  const all = room.facts.filter(f => f.scope === scope);
  const histories = new Map();
  drawGraph(roles, all);
  const rows = all.filter(f => (!selected || [f.owner, f.other, ...f.audience ?? []].includes(selected))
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
  $('role-extra').open = false;
  $('export-card').hidden = !role;
  $('nickname').value = role?.nickname ?? '';
  tone = role?.tone ?? ctx.tones[ctx.state().roles.length % ctx.tones.length];
  const refresh = () => $('portrait-options').replaceChildren(...ctx.tones.map((t, i) => {
    const option = button('', () => {
      tone = t;
      $('profile-avatar').replaceChildren(ctx.avatar('', tone));
      refresh();
    });
    option.setAttribute('aria-label', '形象 ' + (i + 1));
    option.setAttribute('aria-pressed', String(t === tone));
    option.append(ctx.avatar('', t));
    return option;
  }));
  refresh();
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
  return {tone, nickname: $('nickname').value.trim(), ...soundValues(),
    traits: Object.fromEntries(Object.keys(traits).map(k => [k, Number($('trait-' + k).value)]))};
}

export function initStudio(context) {
  ctx = context;
  el = ctx.element;
  $('open-rooms').onclick = () => { ctx.sidebar(false); listRooms(); };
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
  $('filter-member').onchange = $('search-facts').oninput = renderFacts;
}
