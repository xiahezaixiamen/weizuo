import {store as localStorage} from './database.js';
import {yuan} from './billing.js?v=20261212-pace';
const THINKING_KEY = 'weizuo.thinking';
const MAX_ROUNDS = 60;
// Keep enough room for the chat history and other settings in browser storage.
const MAX_LOG_CHARS = 700_000;
const labels = {pending: '等待回复', done: '已回复', silent: '未接话', failed: '失败', cancelled: '已停止', interrupted: '已中断'};
const date = new Intl.DateTimeFormat('zh-CN', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit'});

const dialog = document.getElementById('log-dialog');
const entries = document.getElementById('log-entries');
const thinkingInput = document.getElementById('log-thinking');
const notice = document.getElementById('log-notice');
const filter = document.getElementById('log-role');
let rounds = [];
let thinking = 'auto';
let currentKey;

function dom(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function section(title, content, id, openIds) {
  const details = dom('details');
  details.dataset.logId = id;
  details.open = openIds.has(id);
  details.append(dom('summary', title), content);
  return details;
}

function showCall(call, openIds) {
  const status = (call.finished ? ((call.finished - call.started) / 1000).toFixed(1) + ' 秒 · ' : '') + labels[call.status];
  const body = dom('div', undefined, 'log-call-body');
  body.append(dom('small', date.format(call.started) + ' · ' + (call.model ? call.model+' · ' : '') + (call.thinking ? '思考模式' : '快速回复')));
  if (call.archiveStatus) body.append(dom('small',call.archiveStatus));
  if (call.usage) {
    const u = call.usage;
    body.append(dom('p', u.total == null ? '接口未返回用量' :
      u.total.toLocaleString('zh-CN') + ' tokens · ' + (u.cost == null ? '费用未知' : '约 ' + yuan(u.cost)), 'detail'));
  }
  if (call.error) body.append(dom('p', call.error, 'form-error'));
  if (call.reasoning) {
    body.append(section('模型思考', dom('pre', call.reasoning), call.id + '-reasoning', openIds));
  } else if (call.thinking && call.status !== 'pending') {
    body.append(dom('small', '接口未返回思考内容。'));
  }
  if (call.reply) {
    body.append(dom('h3', call.delivery === 'voice' ? '最终回复 · 语音原文' : '最终回复'), dom('p', call.reply, 'log-text'));
  }
  const context = call.input.map(({role, content}) => (role === 'system' ? '角色设定与记忆' : '群聊上下文') + '\n' + content).join('\n\n');
  body.append(section('发送给模型的内容', dom('pre', context), call.id + '-input', openIds));
  return section(call.role + ' · ' + (call.follow ? '接话' : '首轮') + ' · ' + status, body, call.id, openIds);
}

function render() {
  if (!dialog.open) return;
  const savedScroll = entries.scrollTop;
  const openIds = new Set([...entries.querySelectorAll('details[open]')].map((node) => node.dataset.logId));
  if (!entries.firstChild && rounds.length) openIds.add(rounds.at(-1).id);
  const selected = filter.value;
  const names = [...new Set(rounds.flatMap((round) => round.calls.map((call) => call.role)))];
  filter.replaceChildren(new Option('全部角色', ''), ...names.map((name) => new Option(name, name)));
  filter.value = names.includes(selected) ? selected : '';

  const rows = [];
  for (const round of [...rounds].reverse()) {
    const calls = round.calls.filter((call) => !filter.value || call.role === filter.value);
    if (!calls.length) continue;
    const body = dom('div', undefined, 'log-round-body');
    body.append(dom('small', [...new Set(calls.map(c=>c.model || round.model))].join(' / ')), dom('p', round.message, 'log-text'));
    if (round.omitted) body.append(dom('small', '本轮较早的 ' + round.omitted + ' 条请求日志已滚动清理。'));
    body.append(...calls.map((call) => showCall(call, openIds)));
    const title = date.format(round.time) + ' · ' + round.message.replace(/\s+/gu, ' ').slice(0, 44);
    rows.push(section(title, body, round.id, openIds));
  }
  entries.replaceChildren(...(rows.length ? rows : [dom('p', '发送下一条群消息后，这里会显示各角色的请求和回复。', 'detail')]));
  entries.scrollTop = savedScroll;
}

function save() {
  if (rounds.length > MAX_ROUNDS) rounds = rounds.slice(-MAX_ROUNDS);
  let serialized = JSON.stringify(rounds);
  while (serialized.length > MAX_LOG_CHARS && rounds.length > 1) {
    rounds.shift();
    serialized = JSON.stringify(rounds);
  }
  const recent = rounds[0];
  while (recent && serialized.length > MAX_LOG_CHARS) {
    const index = recent.calls.findIndex((call, i) => i < recent.calls.length - 1 && call.status !== 'pending');
    if (index === -1) break;
    recent.calls.splice(index, 1);
    recent.omitted = (recent.omitted ?? 0) + 1;
    serialized = JSON.stringify(rounds);
  }
  try {
    localStorage.setItem(currentKey, serialized);
    notice.textContent = '';
  } catch {
    notice.textContent = '浏览器空间不足或存储不可用，新的日志仅保留在当前页面。';
  }
  render();
}

export function logKey(id) {
  return id === 'legacy' ? 'weizuo.logs' : 'weizuo.logs.' + id;
}

export function loadLog(id) {
  currentKey = logKey(id);
  rounds = [];
  entries.replaceChildren();
  filter.value = '';
  notice.textContent = '';
  try {
    const saved = JSON.parse(localStorage.getItem(currentKey) ?? '[]');
    if (Array.isArray(saved)) rounds = saved;
    for (const round of rounds) {
      for (const call of round.calls) {
        if (call.status === 'pending') call.status = 'interrupted';
      }
    }
  } catch {
    rounds = [];
    notice.textContent = '暂时无法读取已保存的日志。';
  }
  render();
}

export function initLog() {
  try {
    const saved = localStorage.getItem(THINKING_KEY);
    if (['on','off'].includes(saved)) thinking = saved;
  } catch {
    notice.textContent = '暂时无法读取已保存的思考设置。';
  }
  thinkingInput.value = thinking;
  thinkingInput.onchange = () => {
    thinking = thinkingInput.value;
    try {
      localStorage.setItem(THINKING_KEY, thinking);
    } catch {
      notice.textContent = '思考设置只在当前页面生效。';
    }
  };
  document.getElementById('open-log').onclick = () => {
    entries.replaceChildren();
    dialog.showModal();
    render();
  };
  filter.onchange = () => {
    entries.replaceChildren();
    render();
  };
}

export function beginRound(message, model, deep) {
  const useThinking = thinking === 'on' || (thinking === 'auto' && deep);
  const round = {id: crypto.randomUUID(), time: Date.now(), message, model, thinking: useThinking, calls: []};
  rounds.push(round);
  return round;
}

export function beginCall(round, role, follow, input) {
  const call = {id: crypto.randomUUID(), role, follow, input, thinking: round.thinking, status: 'pending', started: Date.now()};
  round.calls.push(call);
  save();
  return call;
}

export function finishCall(call, status, error = '') {
  Object.assign(call, {status, error, finished: Date.now()});
  save();
}
