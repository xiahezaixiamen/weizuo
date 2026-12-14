import {store as localStorage} from './database.js';
import {bill, speechBill, sumUsage, yuan} from './billing.js?v=20261212-pace';

const $ = id => document.getElementById(id);
const number = n => n == null ? '—' : n.toLocaleString('zh-CN');
const states = {pending:'请求中', received:'已返回', done:'已回复', silent:'未接话', failed:'失败', cancelled:'已停止', interrupted:'已中断'};
export const usageKey = id => 'weizuo.usage.' + id;
let ledger, avatar, state;
const dialog = $('usage-dialog');
const select = $('usage-scope');

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function price(s) {
  if (s.cost == null) return '—';
  return '≈ ' + yuan(s.cost);
}

function receipt(s) {
  if (s.total == null && s.cost == null) return s.pending ? '统计中…' : '用量未返回';
  const partial = s.missing || s.unknownCost;
  return (s.total == null ? '语音' : number(s.total) + ' tokens') +
    (s.cost == null ? ' · 费用未知' : '  ' + price(s)) + (partial ? ' *' : '');
}

function recentRound() {
  return ledger.rows.findLast(r => r.kind !== 'speech' && r.round != null)?.round;
}

function storedRows(key) {
  const rows = JSON.parse(localStorage.getItem(key) ?? '[]');
  if (!Array.isArray(rows) || rows.some(r => !r || typeof r.role !== 'string')) throw new Error();
  return rows;
}

export function refreshRoomUsage() {
  const {room, conversations} = state();
  ledger.others = [];
  ledger.incomplete = false;
  for (const c of conversations) {
    const key = usageKey(c.id);
    if (c.roomId !== room.id || key === ledger.key) continue;
    try {
      for (const row of storedRows(key)) ledger.others.push(row);
    } catch { ledger.incomplete = true; }
  }
  render();
}

function startOf(period) {
  const d = new Date();
  d.setHours(0,0,0,0);
  if (period === 'week') d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  if (period === 'month') d.setDate(1);
  return d.getTime();
}

const roomRows = () => ledger.others.concat(ledger.rows);
const periodRows = period => {
  const since = startOf(period);
  return roomRows().filter(r => r.time >= since);
};

// A deleted conversation leaves only its current day's cost for the spending guard.
const guardKey = () => 'weizuo.spent.' + state().room.id;
function removedToday() {
  const old = JSON.parse(localStorage.getItem(guardKey()) ?? 'null');
  return old?.day === startOf('today') ? old : {cost:0, uncertain:false};
}
const incomplete = s => !!(s.unknownCost || s.pending || s.missing);
const autoRow = r => r.kind !== 'speech' && typeof r.round === 'string' && r.round.startsWith('auto-');
export function retainDailyCost(id) {
  const since = startOf('today');
  try {
    const old = removedToday();
    let s, auto = {};
    try {
      const rows = storedRows(usageKey(id)).filter(r => r.time >= since);
      s = sumUsage(rows);
      auto = sumUsage(rows.filter(autoRow));
    }
    catch { s = {missing:1}; }
    const cost = old.cost + (s.cost ?? 0);
    localStorage.setItem(guardKey(), JSON.stringify({day:since, cost, uncertain: old.uncertain || incomplete(s),
      autoCost:(old.autoCost ?? 0)+(auto.cost ?? 0), autoTokens:(old.autoTokens ?? 0)+(auto.total ?? 0),
      autoCalls:(old.autoCalls ?? 0)+(auto.calls ?? 0)}));
  } catch { ledger.unsaved = true; }
}
export function dailySpend() {
  const rows = periodRows('today');
  const s = sumUsage(rows), auto = sumUsage(rows.filter(autoRow));
  const removed = removedToday();
  return {amount: ((s.cost ?? 0) + removed.cost) / 1e8,
    autoCost:(auto.cost ?? 0)+(removed.autoCost ?? 0), autoTokens:(auto.total ?? 0)+(removed.autoTokens ?? 0),
    autoCalls:auto.calls+(removed.autoCalls ?? 0),
    uncertain: !!(ledger.unreadable || ledger.incomplete || ledger.unsaved || removed.uncertain || incomplete(s) ||
      ledger.persisted !== localStorage.getItem(ledger.key))};
}

export function loadUsage(id, messages, drawAvatar, getState) {
  state = getState;
  avatar = drawAvatar;
  const key = usageKey(id);
  ledger = {key, messages, rows: []};
  try {
    ledger.persisted = localStorage.getItem(key);
    const rows = storedRows(key);
    ledger.rows = rows;
    for (const row of rows) {
      if (row.state === 'pending' || row.state === 'received') row.state = 'interrupted';
    }
  } catch {
    ledger.rows = [];
    ledger.unreadable = true;
  }
  refreshRoomUsage();
}

function persist() {
  if (!ledger.unreadable) {
    try {
      const data = JSON.stringify(ledger.rows);
      localStorage.setItem(ledger.key, data);
      ledger.persisted = data;
      ledger.unsaved = false;
    } catch { ledger.unsaved = true; }
  }
  render();
}

export function startUsage(round, role, model, call) {
  const row = {round, role: role.name, roleId: role.id, tone: role.tone, model, time: call.started,
    memoryChars:call.memoryChars, trigger:call.trigger, thinkingOn: call.thinking, state: 'pending'};
  ledger.rows.push(row);
  persist();
  if (autoRow(row) && ledger.unsaved) {
    ledger.rows.pop();
    render();
    return null;
  }
  return row;
}

export function receiveUsage(row, result) {
  const when = Number.isSafeInteger(result.created) && result.created > 0 ? result.created * 1000 : row.time;
  Object.assign(row, bill(result.usage, row.model, when), {state:'received', time:when});
  persist();
}

export function finishUsage(row, status) {
  row.state = status;
  persist();
}

// A replay belongs to the source message's round. Previews only count toward
// the conversation. Never bill local synthesis or replaying an in-memory WAV.
export async function trackSpeech(message, text, request) {
  const owner = ledger;
  const index = message ? ledger.messages.indexOf(message) : -1;
  const source = ledger.rows.find(r => r.index === index);
  const row = {kind:'speech', role:message?.name ?? '音色试听', roleId:message?.roleId, tone:message?.tone,
    round:source?.round, time:Date.now(), state:'pending'};
  owner.rows.push(row);
  persist();
  try {
    const blob = await request();
    Object.assign(row, speechBill(text), {state:'done'});
    return blob;
  } catch (error) {
    row.state = 'failed';
    throw error;
  } finally {
    if (ledger === owner) persist();
  }
}

function open() {
  const ids = [...new Set(ledger.rows.filter(r => r.round != null).map(r => r.round))].reverse();
  select.replaceChildren(new Option('本房间 · 全部会话', 'room'), new Option('本房间 · 今天', 'today'),
    new Option('本房间 · 本周', 'week'), new Option('本房间 · 本月', 'month'),
    new Option('当前会话', 'all'), ...ids.map((id, i) => {
    const text = typeof id === 'string' ? (id.startsWith('side-') ? '私密对话 / 玩法' : '角色主动聊天') : ledger.messages[id]?.text?.replace(/\s+/g,' ').slice(0,24) ?? '';
    return new Option((i ? '第 ' + (ids.length-i) + ' 轮' : '本轮') + ' · ' + text, id);
  }));
  select.add(new Option('本房间 · 主动聊天','auto'));
  select.value = 'room';
  renderDetails();
  dialog.showModal();
  dialog.scrollTop = 0;
}

function render() {
  const rows = ledger.rows;
  const last = recentRound();
  const all = roomRows();
  const s = sumUsage(all);
  $('usage-now').textContent = last == null ? '' : '当前会话最近一轮 ' + receipt(sumUsage(rows.filter(r => r.round === last)));
  $('usage-total').textContent = '本房间 ' + (all.length ? receipt(s) : ledger.unreadable || ledger.incomplete ? '—' : '0 tokens ≈ ¥0.00');
  $('usage-alert').textContent = ledger.unreadable || ledger.incomplete ? '部分记录无法读取' : ledger.unsaved ? '用量未保存' : '';
  $('open-usage').disabled = false;
  if (dialog.open) renderDetails();
}

function renderDetails() {
  const scope = select.value;
  const all = scope === 'all';
  const rows = scope === 'room' ? roomRows() : scope === 'auto' ? roomRows().filter(autoRow) : ['today','week','month'].includes(scope) ? periodRows(scope)
    : ledger.rows.filter(r => all || String(r.round) === scope);
  if (!all) rows.sort((a,b) => a.time - b.time);
  const s = sumUsage(rows);
  const chatOnly = rows.filter(r => r.kind !== 'speech');
  const chat = sumUsage(chatOnly);
  const mem = chatOnly.reduce((n,r)=>n+(r.memoryChars || 0),0);
  $('usage-insights').textContent = '主动聊天 ' + (rows.some(autoRow) ? receipt(sumUsage(rows.filter(autoRow))) : '0 tokens') +
    ' · 未接话 ' + (chat.calls ? (100*chat.silent/chat.calls).toFixed(1) : 0) + '%' +
    (mem ? ' · 记忆与档案约 ' + number(mem) + ' 字符' : '');
  drawTrend();
  const warnings = [];
  if (scope === 'room' && ledger.others.length) warnings.push('包含本房间其他会话的用量。');
  if (!rows.length) warnings.push('发送消息后，DeepSeek 返回的用量会显示在这里。');
  if (all && ledger.messages.length && !ledger.rows.some(r => r.round === 0 || typeof r.round === 'string'))
    warnings.push('历史消息缺少用量，只统计有记录的请求。');
  if (s.pending) warnings.push(s.pending + ' 次请求还在统计。');
  if (s.missing) warnings.push(s.missing + ' 次没有返回用量，未计入合计。');
  if (s.unknownCost) warnings.push(s.unknownCost + ' 次无法估价，金额仅含已知费用。');
  if (s.cacheUnknown) warnings.push(s.cacheUnknown + ' 次缺少缓存信息，费用按未命中估算。');
  if (s.splitUnknown) warnings.push('部分请求只返回总量，明细仅含已知部分。');
  if (s.thinkingUnknown) warnings.push('部分思考用量未单独返回。');
  if ($('usage-alert').textContent) warnings.push($('usage-alert').textContent);
  $('usage-warning').textContent = warnings.join(' ');
  $('usage-tokens').textContent = number(s.total);
  $('usage-money').textContent = price(s);
  $('usage-count').textContent = chatOnly.length + ' 次模型请求' + (s.silent ? '，含 ' + s.silent + ' 次未接话' : '');
  $('usage-hit').textContent = s.measuredInput ? (100*s.hit/s.measuredInput).toFixed(1) + '%' : '—';
  $('usage-prompt').textContent = number(s.total == null || (s.splitUnknown && !s.input) ? null : s.input);
  $('usage-output').textContent = number(s.total == null || (s.splitUnknown && !s.output) ? null : s.output);
  $('usage-reason').textContent = number(s.total == null || (s.thinkingUnknown && !s.thinking) ? null : s.thinking);
  $('usage-hits').textContent = s.measuredInput ? number(s.hit) : '—';
  $('usage-miss').textContent = s.measuredInput ? number(s.measuredInput-s.hit) : '—';
  $('usage-chat').textContent = price(chat);
  $('usage-speech').textContent = s.chars ? number(s.chars) + ' 计费字符　' + price({cost:s.speech}) : '未计入语音费用';
  $('usage-split').replaceChildren(...[['cached',s.hit],['uncached',s.measuredInput-s.hit],['unknown',s.input-s.measuredInput],['generated',s.output]].map(([cls,n]) => {
    const segment = el('span', cls);
    segment.style.width = (s.total ? n/s.total*100 : 0) + '%';
    return segment;
  }));
  const groups = new Map();
  for (const row of rows) {
    const id = row.roleId ?? row.role;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  const people = [...groups.values()].map(list => ({name:list.at(-1).role, list, totals:sumUsage(list)}))
    .sort((a,b) => (b.totals.total ?? 0)-(a.totals.total ?? 0));
  $('usage-actors').replaceChildren(...people.map(({name, list, totals}) => {
    const row = el('div', 'actor-usage');
    const caption = el('div', 'actor-name');
    caption.append(el('strong','',name),el('small','', list.length + ' 次' + (totals.silent ? ' · 未接话 ' + totals.silent : '')));
    const bar = el('div', 'actor-bar');
    const fill = el('i');
    fill.style.width = (s.total ? (totals.total ?? 0)/s.total*100 : 0) + '%';
    bar.append(fill);
    row.append(avatar({name, tone:list[0].tone, roleId:list[0].roleId}), caption, bar, el('span','actor-tokens',number(totals.total)), el('strong','actor-price',price(totals)));
    return row;
  }));
  $('usage-actor-block').hidden = !people.length;
  $('usage-lines').replaceChildren(...rows.slice().reverse().map(row => {
    const line = el('div','usage-line');
    const speech = row.kind === 'speech';
    const label = speech ? '云端语音' : row.model + (row.peak == null ? '' : row.peak ? ' · 高峰' : ' · 空闲');
    const status = speech && row.state === 'done' ? '已合成' : states[row.state];
    line.append(el('strong','',row.role + ' · ' + status),el('span','',receipt(row)),
      el('small','',new Date(row.time).toLocaleString('zh-CN') + ' · ' + label + (row.trigger ? ' · '+row.trigger : '')),
      el('small','',speech ? (row.chars == null ? '未确认费用' : number(row.chars) + ' 字符') :
        '输入 ' + number(row.input) + ' · 命中 ' + number(row.hit) + ' · 输出 ' + number(row.output) + ' · 思考 ' + number(row.thinking)));
    return line;
  }));
}

$('open-usage').onclick = () => open();
select.onchange = renderDetails;

function drawTrend() {
  const days = Number($('trend-period').value), bars = $('trend-bars');
  const dates = Array.from({length:days},(_,i) => {
    const d = new Date(startOf('today'));
    d.setDate(d.getDate()-days+i+1);
    return d;
  });
  const buckets = new Map(dates.map(d=>[d.toDateString(),[]]));
  for (const r of roomRows()) buckets.get(new Date(r.time).toDateString())?.push(r);
  const sums = Array.from(buckets.values(),sumUsage);
  const high = Math.max(1,...sums.map(s=>s.cost || 0));
  const people = new Map();
  for (const r of Array.from(buckets.values()).flat()) if (r.roleId) {
    const person = people.get(r.roleId) ?? {name:r.role,cost:0,total:0};
    person.total += r.total || 0;
    person.cost += r.cost || 0;
    people.set(r.roleId,person);
  }
  $('trend-people').textContent = [...people.values()].map(p=>p.name+' 日均 '+number(Math.round(p.total/days))+' tokens · '+yuan(p.cost/days)).join('　');
  bars.replaceChildren(...dates.map((d,i) => {
    const bar = el('button','trend-day');
    bar.style.setProperty('--bar-height',Math.max(3,Math.round(100*(sums[i].cost||0)/high))+'%');
    const detail = d.toLocaleDateString('zh-CN')+'　'+(buckets.get(d.toDateString()).length ? receipt(sums[i]) : '无用量');
    bar.title = detail;
    bar.setAttribute('aria-label',detail);
    bar.onclick = () => {
      for (const item of bars.children) item.setAttribute('aria-pressed',String(item === bar));
      $('trend-day').textContent = detail;
    };
    return bar;
  }));
  bars.lastChild.click();
}
$('trend-period').onchange = drawTrend;
