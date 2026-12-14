import {feeling, outlook, between, eventTime} from './life.js?v=20261212-pace';

export function inHours({start,end}, now = new Date()) {
  const t = String(now.getHours()).padStart(2,'0') + ':' + String(now.getMinutes()).padStart(2,'0');
  return start < end ? start <= t && t < end : t >= start || t < end;
}

export function rhythm(role, now = new Date()) {
  const fallback = (role.traits?.initiative ?? 50) >= 70 ? '07:00' : '08:00';
  const {start = fallback, end = '23:00', busy = false, off = false} = role.routine ?? {};
  const asleep = !inHours({start,end},now);
  const working = busy && !asleep && now.getDay() % 6 && inHours({start:'09:00',end:'18:00'},now);
  const label = asleep ? '休息中' : working ? '忙碌中' : '有空';
  return {start,end,busy,off,label,eligible:!off && !asleep && !working};
}

export function atmosphere(messages, now = Date.now()) {
  const recent = messages.slice(-16).filter(m => now-m.time < 30*60000);
  const last = recent.slice(-4).map(m => m.text).join(' ');
  if (/别吵|烦死|闭嘴|滚开|冷静一下|不想吵|别争了/.test(last)) return '紧张';
  if (/难过|失落|不开心|好累|伤心|想哭|焦虑/.test(last)) return '低落';
  if (/讨论|论证|分析一下|方案|利弊/.test(last)) return '讨论中';
  if (recent.filter(m => now-m.time < 5*60000).length >= 6) return '热闹';
  return !recent.length || now-recent.at(-1).time >= 5*60000 ? '安静' : '轻松';
}

const advice = {紧张:'先缓和分歧，不拱火',低落:'先倾听，少追问',讨论中:'紧扣观点，用具体依据回应',
  热闹:'不抢话，避免重复',安静:'从熟悉的话题轻轻接起',轻松:'顺着大家的节奏'};
export function toneHint(role, messages) {
  const mood = atmosphere(messages);
  return '模拟状态为' + rhythm(role).label + '，群聊' + mood + '，' + advice[mood] + '。';
}

// Only public, still visible conversation items may seed an unsolicited topic.
export function unfinished(room, chat, messages, now = Date.now()) {
  const result = [];
  const omitted = new Set(room.omitted[chat]);
  for (let i=messages.length-1; i>=Math.max(0,messages.length-100); i--) {
    const m = messages[i];
    if (i<(room.topics?.[chat]?.at(-1)?.at??0)) break;
    if (omitted.has(i) || !m.time || now-m.time > 7*86400000 || m.proactive) continue;
    if (m.name !== '我' && !m.roleId) continue;
    const plan = /明天|明早|明晚|周末|下次|改天|回头|等我|之后再|约好|答应|接着聊|记得问|今天.*(?:考试|面试|比赛)/.test(m.text);
    if (!plan && !(m.name === '我' && /[？?]$/.test(m.text) && i === messages.length-1)) continue;
    const day = new Date(m.time);
    if (/明天|明早|明晚/.test(m.text)) day.setDate(day.getDate()+1);
    if (/周末/.test(m.text)) day.setDate(day.getDate()+((6-day.getDay()+7)%7));
    if (/明天|明早|明晚|周末/.test(m.text)) day.setHours(/明晚/.test(m.text)?18:8,0,0,0);
    if (now < day.getTime()) continue;
    if (messages.slice(i+1).some(r => /不用再|取消了|已经结束|不提了|不去了|已解决/.test(r.text))) continue;
    result.push({id:chat+'-'+i,role:m.roleId,author:m.name,text:m.text.slice(0,100),index:i});
    if (result.length === 5) break;
  }
  return result;
}

export function pickStarter(state, guard, plan, manual, now = Date.now()) {
  const {room,messages,roles,selectedChat} = state;
  const pending = unfinished(room,selectedChat,messages,now).filter(item => !guard.used.includes(item.id));
  const candidates = roles.filter(role => !role.routine?.off && (manual || (rhythm(role,new Date(now)).eligible &&
    now - (guard.spoke[role.id] || 0) >= plan.gap*60000)));
  const last = messages.findLast(m => m.name === '我');
  const recent = messages.slice(-12);
  const ranked = candidates.map(role => {
    const access=room.access?.[role.id];
    const allowed=pending.filter(t=>t.index >= (access?.starts?.[selectedChat]??0));
    const task = allowed.find(t => t.role === role.id || (!t.role && t.text.includes(role.name))) ??
      allowed.find(t => !t.role && !roles.some(r => t.text.includes(r.name)));
    const facts=room.topics?.[selectedChat]?.at(-1)?.blank?[]:room.facts.filter(f=>!access || f.time>=access.time && (!f.source || f.source.index >= (access.starts[f.source.chat]??0)));
    const story = facts.findLast(f => f.scope === 'story' && f.owner === role.id &&
      !guard.used.includes(f.id) && now-eventTime(f) < 3*86400000 &&
      (!f.source || !room.omitted[f.source.chat]?.includes(f.source.index)));
    const latest = facts.findLast(f => f.scope === 'relation' && f.other === role.id && f.category === '质疑' &&
      !guard.used.includes(f.id) && now-eventTime(f) < 12*3600000 && roles.some(r => r.id === f.owner));
    const seed = task ? {id:task.id,label:'约定跟进',text:task.author+'之前说过「'+task.text+'」。问问后续，不假设结果。'} :
      plan.social && latest ? {id:latest.id,label:'分歧后续',text:'温和地回应'+roles.find(r=>r.id===latest.owner).name+'的观点「'+latest.text.slice(0,70)+'」。'} :
      story ? {id:story.id,label:'生活分享',text:'延续自己的虚构日常「'+story.text+'」，聊一点新进展。'} :
      {label:'自然问候',text:'接续最近的公开话题或分享简短虚构近况，不重复问候。'};
    const preference = last?.text.includes(role.name) ? 12 : 0;
    const score = (role.traits?.initiative ?? 50) + feeling(room,role.id,now)[2] + preference + Math.random()*12
      + (task ? 120 : seed.id ? 32 : 0) - recent.filter(m=>m.roleId===role.id).length*12;
    return {role,score,seed};
  }).sort((a,b)=>b.score-a.score);
  if (!ranked.length) return;
  const [first,...others] = ranked;
  const affinity = b => {
    const {metrics:m} = outlook(room,first.role.id,b.role.id);
    return m.默契度*.2 + m.好感度*.15 + m.竞争意识*.1;
  };
  others.sort((a,b)=>b.score+affinity(b)-a.score-affinity(a));
  return {seed:first.seed,roles:[first.role,...others.map(e=>e.role)]};
}

export function bondSummary(room,a,b) {
  const events = room.facts.filter(f => f.scope === 'relation' && between(f,a,b));
  const last = events.at(-1);
  if (!last) return '';
  if (Date.now()-eventTime(last) > 30*86400000) return '久未联系';
  if (events.slice(-6,-1).some(f => f.category === '质疑') &&
      (last.category === '修正' || /抱歉|误会|对不起|我错了/.test(last.text))) return '分歧缓和';
  const {metrics:m} = outlook(room,a,b);
  if (m.好感度 >= 65 && events.filter(f=>f.owner===a).length >= 3) return '常常主动回应';
  return '';
}
