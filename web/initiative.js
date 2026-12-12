import {dailySpend} from './usage.js?v=20261212-life';
import {yuan} from './billing.js';

const $ = id => document.getElementById(id);
const defaults = {enabled:false, start:'09:00', end:'22:00', gap:30, budget:0.5};
const key = room => 'weizuo.initiative.' + room.id;
let ctx, openedAt = Date.now();
export function resetIdle() { openedAt = Date.now(); }
const read = room => ({...defaults, ...JSON.parse(localStorage.getItem(key(room)) || '{}')});
const last = room => Number(localStorage.getItem(key(room) + '.last')) || 0;

export function inHours({start,end}, now = new Date()) {
  const time = String(now.getHours()).padStart(2,'0') + ':' + String(now.getMinutes()).padStart(2,'0');
  return start < end ? start <= time && time < end : time >= start || time < end;
}

export function allowInitiative() {
  const plan = read(ctx.state().room);
  if (plan.enabled !== true || !Number.isFinite(plan.budget) || plan.budget <= 0 || plan.budget > 1000 ||
      ![5,15,30,60,180].includes(plan.gap)) return '请先开启主动聊天并保存有效设置。';
  if (document.hidden || !inHours(plan)) return '当前不在主动聊天时段。';
  const spend = dailySpend();
  if (spend.uncertain) return '今日有请求的费用尚未确认，已暂停主动聊天。';
  if (!(spend.amount < plan.budget)) return '已达到今日预算，主动聊天暂停至明天。';
  return '';
}

function tryStart(manual) {
  const {room, roles, busy, messages} = ctx.state();
  if (!room || !roles.length || document.hidden) return;
  if (!manual && (!document.hasFocus() || document.querySelector('dialog[open]'))) return;
  const plan = read(room);
  if (!manual && (!plan.enabled || !inHours(plan))) return;
  const idleSince = Math.max(openedAt, last(room), messages.at(-1)?.time || 0);
  if (!manual && Date.now() - idleSince < plan.gap * 60000) return;
  const warning = busy ? '请等当前回复完成。' : $('draft').value.trim() ? '请先处理输入框中的草稿。' :
    !ctx.configured() ? '请先配置 DeepSeek。' : allowInitiative();
  if (warning) {
    if (manual) $('cast-status').textContent = warning;
    return;
  }
  localStorage.setItem(key(room) + '.last',String(Date.now()));
  if (manual) $('cast').close();
  ctx.initiate();
}

export function showInitiative() {
  const plan = read(ctx.state().room);
  $('idle-on').checked = plan.enabled;
  for (const id of ['start','end','gap','budget']) $('idle-' + id).value = plan[id];
  const spend = dailySpend();
  $('idle-spend').textContent = '本房间今日已用约 ' + yuan(Math.round(spend.amount * 1e8)) +
    (spend.uncertain ? ' · 部分费用待确认' : '') + (plan.enabled ? ' · 已开启' : ' · 未开启');
  $('idle-now').disabled = !plan.enabled;
}

export function initInitiative(context) {
  ctx = context;
  $('idle-form').oninput = () => {
    $('idle-now').disabled = true;
    $('cast-status').textContent = '保存后生效。';
  };
  $('idle-form').onsubmit = e => {
    e.preventDefault();
    const {room} = ctx.state();
    const plan = {enabled:$('idle-on').checked, start:$('idle-start').value, end:$('idle-end').value,
      gap:Number($('idle-gap').value), budget:Number($('idle-budget').value)};
    try {
      localStorage.setItem(key(room) + '.last',String(Date.now()));
      localStorage.setItem(key(room),JSON.stringify(plan));
      if (!plan.enabled) ctx.stopInitiative();
      showInitiative();
      $('cast-status').textContent = plan.enabled ? allowInitiative() || '已保存，空闲 ' + plan.gap + ' 分钟后可以主动聊天。' : '已关闭主动聊天。';
    } catch { $('cast-status').textContent = '无法保存本机设置。'; }
  };
  $('idle-now').onclick = () => tryStart(true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) ctx.stopInitiative();
    else resetIdle();
  });
  $('draft').addEventListener('input', resetIdle);
  setInterval(() => {
    try { tryStart(false); } catch { /* No stored permissions or ledger, no automatic calls. */ }
  },15000);
}
