import {store as localStorage} from './database.js';
import {dailySpend} from './usage.js?v=20261212-pace';
import {yuan} from './billing.js?v=20261212-pace';
import {inHours, pickStarter, atmosphere, unfinished} from './rhythm.js';
export {inHours};

const $ = id => document.getElementById(id);
const defaults = {enabled:false, social:false, start:'09:00',end:'22:00',gap:30,budget:0.5,
  purse:0.08,tokens:12000,calls:4,limit:2,mode:'natural'};
const key = room => 'weizuo.initiative.' + room.id;
function read(room) {
  try { return {...defaults,...JSON.parse(localStorage.getItem(key(room)) || '{}')}; }
  catch { return {...defaults}; }
}
const last = room => Number(localStorage.getItem(key(room) + '.last')) || 0;
let ctx, openedAt = Date.now(), present = 0;
export const desktop = location.origin==='https://weizuo.example' ? window.chrome?.webview : null;
let trayAllowed = false;
export function resetIdle() { openedAt = Date.now(); }

function guardFor(room) {
  try {
    const g = {used:[],spoke:{},unanswered:0,pause:0,...JSON.parse(localStorage.getItem(key(room)+'.guard') || '{}')};
    if (Array.isArray(g.used) && g.spoke && Number.isInteger(g.unanswered) && Number.isFinite(g.pause)) return g;
  } catch { /* Keep manual messaging available. */ }
  disabled = '主动聊天记录无法读取，已暂停自动发言。';
  return {used:[],spoke:{},unanswered:0,pause:0};
}
function saveGuard(room,g) {
  localStorage.setItem(key(room)+'.guard',JSON.stringify(g));
}
function visible() {
  return !document.hidden && document.hasFocus();
}

export function noteHuman(text) {
  const {room} = ctx.state();
  const g = guardFor(room);
  present = Date.now();
  g.unanswered = 0;
  const resume = /^(?:恢复主动聊天|解除免打扰|可以继续主动聊天了)[。！!]*$/.test(text);
  const stop = !resume && !/[?？]/.test(text) && /(?:别|不要|不用|停止|暂停|先别)(?:再|来|主动|给我|继续|发消息|来群里|跟我)*(?:打扰|找我|叫我|问我|搭话|发消息|主动聊天|主动发言|聊天了|吵我)|^(?:开启)?免打扰|我要睡觉了|我先去忙/.test(text);
  if (stop) {
    const until = new Date();
    if (/今天|今晚|睡觉/.test(text)) until.setHours(24,0,0,0);
    else until.setHours(until.getHours()+2);
    g.pause = until.getTime();
  } else if (resume) g.pause = 0;
  try { saveGuard(room,g); }
  catch {
    ctx.stopInitiative();
    present = 0;
    disabled = '无法保存免打扰状态，已停止本页面的主动聊天。';
    return stop || resume ? disabled : undefined;
  }
  if (stop || resume) {
    ctx.stopInitiative();
    if (resume) return '已解除免打扰，仍遵循房间开关。';
    if (!/[，,。！!；;\n].*\S/.test(text)) return '已暂停主动聊天至 '+new Date(g.pause).toLocaleString('zh-CN')+'，可在角色中心提前恢复。';
  }
}
let disabled = '';

function valid(plan) {
  const number = (v,max) => Number.isFinite(v) && v > 0 && v <= max;
  return plan.enabled === true && typeof plan.social === 'boolean' && number(plan.budget,1000) &&
    number(plan.purse,1000) && number(plan.tokens,1000000) && number(plan.calls,50) &&
    [plan.tokens,plan.calls].every(Number.isInteger) && [2,3,5].includes(plan.limit) &&
    [5,15,30,60,180].includes(plan.gap) && ['economy','natural','lively'].includes(plan.mode) &&
    [plan.start,plan.end].every(t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(t));
}

export function allowInitiative(turn, estimate) {
  const {room} = ctx.state(), plan=read(room);
  if (ctx.state().partial) return '会话记录不完整，主动聊天暂停。';
  if (disabled) return disabled;
  if (!valid(plan)) return '请先开启主动聊天并保存有效设置。';
  if (!navigator.locks) return '当前浏览器无法协调多窗口，已暂停主动聊天。';
  if (turn && (turn.roomId !== room.id || turn.social && !plan.social)) return '主动聊天设置已更改。';
  const tray = Boolean(desktop && trayAllowed && turn?.tray && plan.social);
  if ((document.hidden && !tray) || !inHours(plan)) return '当前不在主动聊天时段。';
  const g=guardFor(room);
  if (disabled) return disabled;
  if (g.pause>Date.now()) return '免打扰中，已暂停主动聊天。';
  if (turn && !turn.manual && ((!visible() && !tray) || $('draft').value.trim() || document.querySelector('dialog[open]') ||
    (!plan.social && Date.now()-present>90000))) return '当前不适合主动发言。';
  const spend = dailySpend();
  if (spend.uncertain) return '今日有请求的费用尚未确认，已暂停主动聊天。';
  if (estimate && estimate.cost == null) return '当前模型费用未知，已暂停主动聊天。';
  if (spend.amount >= plan.budget || spend.amount+(estimate?.cost ?? 0)/1e8 > plan.budget) return '已达到今日预算或余额不足，主动聊天暂停。';
  if (spend.autoCalls >= plan.calls) return '今日主动请求已达上限。';
  if (spend.autoTokens >= plan.tokens || spend.autoTokens+(estimate?.total ?? 0) > plan.tokens) return '今日主动聊天剩余 Token 不足。';
  if (spend.autoCost >= plan.purse*1e8 || spend.autoCost+(estimate?.cost ?? 0) > plan.purse*1e8) return '今日主动聊天剩余预算不足。';
  return '';
}

function tryStart(manual,tray=false) {
  const state = ctx.state();
  const {room,roles,busy,messages,selectedChat} = state;
  if (!room || !roles.length || (document.hidden && !tray)) return;
  const plan = read(room);
  if (tray && !(desktop && trayAllowed && plan.social)) return;
  if (!manual && (!plan.enabled || (!visible() && !tray) || document.querySelector('dialog[open]') || !inHours(plan))) return;
  const g = guardFor(room), now = Date.now();
  if (!manual) {
    const user = messages.findLast(m=>m.name==='我');
    if (!plan.social && (!user || !present || now-present>90000 || g.unanswered)) return;
    if (g.unanswered >= 3 || ['紧张','热闹'].includes(atmosphere(messages,now))) return;
    const idleSince = Math.max(openedAt,last(room),messages.at(-1)?.time || 0);
    if (!plan.social && present < idleSince+plan.gap*60000) return;
    if (now-idleSince < plan.gap*60000*(g.unanswered>=2 ? 2 : 1)) return;
  }
  const warning = busy ? '请等当前回复完成。' : $('draft').value.trim() ? '请先处理输入框中的草稿。' :
    !ctx.configured() ? '请先配置 DeepSeek。' : allowInitiative({manual,tray,social:plan.social,roomId:room.id});
  if (warning) { if (manual) $('cast-status').textContent = warning; return; }
  const pick = pickStarter(state,g,plan,manual,now);
  if (!pick) { if (manual) $('cast-status').textContent='没有允许主动发言的角色。'; return; }
  if (!manual && plan.mode === 'economy' && !pick.seed.id) return;
  if (manual) $('cast').close();
  const limit = !plan.social || room.mode==='single' || plan.mode==='economy' ? 1 :
    Math.min(plan.mode==='lively' ? 5 : 3,plan.limit,pick.roles.length);
  const turn = {roomId:room.id,chat:selectedChat,manual,tray,social:plan.social,limit,seed:pick.seed};
  ctx.initiate(turn,pick.roles);
}

export function reserveSpeaker(turn,role,first) {
  const {room} = ctx.state(), g = guardFor(room);
  if (first) {
    localStorage.setItem(key(room)+'.last',String(Date.now()));
    g.unanswered++;
    if (turn.seed.id) g.used = [...g.used,turn.seed.id].slice(-100);
  }
  g.spoke[role.id] = Date.now();
  saveGuard(room,g);
}

function syncControls() {
  const social=$('idle-social'), limit=$('idle-limit');
  social.disabled=!$('idle-on').checked;
  if (social.disabled) social.checked=false;
  limit.disabled=!social.checked || $('idle-mode').value==='economy';
  limit.hidden=limit.disabled;
  $('idle-one').hidden=!limit.disabled;
  const natural=$('idle-mode').value==='natural';
  limit.querySelector('[value="5"]').disabled=natural;
  if (natural && limit.value==='5') limit.value='3';
}

export function showInitiative() {
  const {room,messages,selectedChat} = ctx.state();
  const plan=read(room), g=guardFor(room), spend=dailySpend();
  $('idle-on').checked = plan.enabled === true;
  $('idle-social').checked = plan.social === true;
  for (const k of ['start','end','gap','budget','purse','tokens','calls','limit','mode']) $('idle-'+k).value = plan[k];
  syncControls();
  const state = !plan.enabled ? '已关闭' : g.pause>Date.now() ? '免打扰至 '+new Date(g.pause).toLocaleString('zh-CN') :
    g.unanswered >= 3 ? '无人回应，已暂停' : !plan.social && g.unanswered ? '等待你发言' :
    allowInitiative() || (plan.social ? '允许自行闲聊' : '只在你活跃时问候');
  $('idle-state').textContent = state;
  $('idle-resume').hidden = !(g.pause>Date.now() || g.unanswered);
  $('idle-spend').textContent = '今日主动 '+spend.autoCalls+' / '+plan.calls+' 次　'+spend.autoTokens.toLocaleString()+' / '+plan.tokens.toLocaleString()+' tokens\n'+
    '主动费用 '+yuan(spend.autoCost)+' / '+yuan(plan.purse*1e8)+'　房间累计 '+yuan(Math.round(spend.amount*1e8))+
    (spend.uncertain ? ' · 部分费用待确认' : '');
  $('idle-now').disabled = !plan.enabled;
  $('idle-climate').textContent = '群里现在'+atmosphere(messages);
  const list = $('idle-topics');
  list.replaceChildren();
  const todo = unfinished(room,selectedChat,messages).filter(t=>!g.used.includes(t.id));
  for (const item of todo) {
    const row = ctx.element('li'), remove = ctx.element('button','','忽略');
    remove.type = 'button';
    remove.onclick = () => {
      const current = guardFor(room);
      current.used = [...current.used,item.id].slice(-100);
      saveGuard(room,current);
      row.remove();
    };
    row.append(ctx.element('span','',item.author+' · '+item.text),remove);
    list.append(row);
  }
  $('idle-topics-block').hidden = !todo.length;
}

export function initInitiative(context) {
  ctx=context;
  desktop?.addEventListener('message',event=>{
    if (event.data==='tray-stop') {
      trayAllowed=false;
      ctx.stopInitiative();
      resetIdle();
    } else if (event.data==='tray-tick') {
      trayAllowed=true;
      try { tryStart(false,true); } catch { /* Never issue a request without a readable policy. */ }
    }
  });
  $('idle-form').oninput = () => {
    $('idle-now').disabled = true;
    syncControls();
    $('cast-status').textContent = '保存后生效。';
  };
  $('idle-form').onsubmit = e => {
    e.preventDefault();
    const {room}=ctx.state();
    const plan={enabled:$('idle-on').checked,social:$('idle-on').checked && $('idle-social').checked};
    for (const k of ['start','end','mode']) plan[k]=$('idle-'+k).value;
    for (const k of ['gap','budget','purse','tokens','calls','limit']) plan[k]=Number($('idle-'+k).value);
    try {
      localStorage.setItem(key(room)+'.last',String(Date.now()));
      localStorage.setItem(key(room),JSON.stringify(plan));
      ctx.stopInitiative();
      resetIdle();
      showInitiative();
      $('cast-status').textContent = plan.enabled ? allowInitiative() || '已保存，最早在空闲 '+plan.gap+' 分钟后发起。' : '已关闭主动聊天。';
    } catch { $('cast-status').textContent = '无法保存本机设置。'; }
  };
  $('idle-resume').onclick = () => {
    const {room}=ctx.state();
    saveGuard(room,{...guardFor(room),pause:0,unanswered:0});
    resetIdle();
    showInitiative();
    $('cast-status').textContent='已恢复，重新计算空闲时间。';
  };
  $('idle-now').onclick = () => tryStart(true);
  for (const name of ['pointerdown','keydown','wheel','touchstart']) document.addEventListener(name, e => {
    if (e.isTrusted && visible()) present = Date.now();
  },{passive:true});
  document.addEventListener('visibilitychange', () => {
    present = 0;
    if (document.hidden) ctx.stopInitiative();
    else resetIdle();
  });
  window.addEventListener('blur',()=>{ present=0; ctx.stopInitiative(); });
  window.addEventListener('storage',e=>{
    if (e.key?.startsWith('weizuo.initiative.')) ctx.stopInitiative();
    if (e.key?.startsWith('weizuo.usage.') || e.key==='weizuo.conversations') {
      disabled='其他页面已更新房间或用量，请刷新后再开启主动聊天。';
      ctx.stopInitiative();
    }
  });
  $('draft').addEventListener('input',()=>{resetIdle();ctx.stopInitiative();});
  setInterval(() => {
    try { tryStart(false); } catch { /* Fail closed if permissions or usage cannot be read. */ }
  },15000);
}
