// Room-local, deterministic impressions. Recompute from surviving public events.
import {fact, stances} from './library.js?v=20261212-pace';

export const origins = ['初次见面','老朋友','青梅竹马','同事','搭档','竞争对手','久别重逢'];
const seeds = [[0,0,0,0,0],[55,20,16,12,0],[75,25,20,20,0],[30,3,8,4,6],[45,12,17,24,4],[38,0,0,4,35],[50,12,8,8,0]];
const clamp = n => Math.max(0, Math.min(100, Math.round(n)));
export const eventTime = f => f.revisions?.[0]?.time ?? f.time;
const support = f => ['认同','补充'].includes(f.category) || f.scope === 'like';
const direct = f => ['relation','exchange','like'].includes(f.scope);
export const between = (f,a,b) => !!f.owner && ((f.owner === a && (f.other || '') === b) || (f.owner === b && f.other === a));
const isVisible = (room,f) => !f.source || !room.omitted[f.source.chat]?.includes(f.source.index);
const brief = s => s.length > 60 ? s.slice(0,59) + '…' : s;

export function recordLife(role, other, reply, decision, source, userText) {
  const facts = [];
  if (!other && reply.replyTo === '我' && userText) {
    const exchange = fact('exchange', reply.text.slice(0,140), role.id, source, undefined,
      stances.includes(decision.stance) ? decision.stance : '交流');
    if (/不同意|不赞成|你错了|不靠谱|不认同/.test(userText)) exchange.effect = -1;
    else if (/谢谢|辛苦|说得好|说得对|赞同|我同意|别难过|加油/.test(userText)) exchange.effect = 1;
    facts.push(exchange);
  }
  if (decision.life && decision.life.length <= 100 && reply.text.includes(decision.life)
      && /我/.test(decision.life) && !/[?？]/.test(decision.life)) {
    facts.push(fact('story', decision.life, role.id, source));
  }
  return facts;
}

export function feeling(room, id, now = Date.now()) {
  let value = 0;
  for (const f of room.facts) {
    if (!direct(f) || (f.owner !== id && f.other !== id) || !isVisible(room,f)) continue;
    const age = Math.max(0, now - eventTime(f));
    if (age >= 21600000) continue;
    const impact = f.scope === 'exchange' ? (f.effect || 0) :
      f.other === id ? (support(f) ? 1 : f.category === '质疑' ? -1 : /别难过|没关系|别担心|抱抱/.test(f.text) ? 1 : 0) :
      f.category === '修正' ? -.35 : 0;
    value += impact * (1 - age / 21600000);
  }
  if (value > 1.6) return ['兴奋','excited',10];
  if (value > .45) return ['愉快','happy',5];
  if (value < -1.6) return ['不服气','defiant',-6];
  if (value < -.45) return ['有些低落','low',-10];
  return ['平静','calm',0];
}

export function outlook(room, a, b) {
  const facts = room.facts.filter(f => between(f,a,b) && isVisible(room,f));
  const origin = facts.find(f => f.scope === 'origin');
  const [familiar, fond, trust, sync, rival] = seeds[Math.max(0, origins.indexOf(origin?.category))];
  const events = facts.filter(direct).sort((x,y) => eventTime(x) - eventTime(y));
  const recent = events.slice(-24);
  const mine = recent.filter(f => f.owner === a);
  const theirs = recent.filter(f => f.other === a);
  const good = mine.filter(support).length;
  const warmth = theirs.filter(support).length + mine.filter(f => f.effect === 1).length;
  const push = mine.filter(f => f.category === '质疑').length;
  const opposed = theirs.filter(f => f.category === '质疑').length + mine.filter(f => f.effect === -1).length;
  const repair = theirs.filter(f => f.category === '修正').length;
  const metrics = {
    熟悉度:clamp(familiar + Math.sqrt(events.length)*11),
    好感度:clamp(50 + fond + 2*good + 4*warmth - push - 2*opposed),
    信任度:clamp(45 + trust + 2*good + 3*warmth + 4*repair - opposed),
    默契度:clamp(sync + recent.filter(support).length*6),
    竞争意识:clamp(rival + push*9 + opposed*4)
  };
  return {origin, metrics, count:events.length};
}

export function memories(room, id, peer) {
  const list = [];
  const seen = new Set();
  const ordered = room.facts.filter(f => (f.owner === id || f.other === id) && isVisible(room,f)
    && (peer === undefined || (f.scope !== 'story' && between(f,id,peer)))).sort((a,b) => eventTime(a)-eventTime(b));
  for (const f of ordered) {
    const other = (f.owner === id ? f.other : f.owner) || '';
    let title = {story:'生活片段 · 虚构', episode:'共同回忆'}[f.scope];
    if (f.scope === 'relation' || f.scope === 'exchange') {
      if (/对不起|抱歉|我错了|是我不对/.test(f.text)) title = '主动道歉';
      else if (/别怪|替.{1,12}说|站在.{1,12}这边|我支持你/.test(f.text)) title = '替对方说话';
      else if (/终于.{0,12}(完成|做完|搞定)|咱们做到了|我们成功了/.test(f.text)) title = '一起完成目标';
      else if (/老梗|暗号|咱俩的梗|我们的梗/.test(f.text)) title = '共同的梗';
      else if (f.category === '认同') title = '首次认同';
      else if (f.category === '质疑') title = '首次分歧';
      else if (f.category === '修正') title = '改变看法';
      const key = other + '/' + title;
      if (title?.startsWith('首次') && seen.has(key)) continue;
      seen.add(key);
    }
    if (title) list.push({f, title, other});
  }
  return list.reverse();
}

export function lifeContext(room, role, roles, peer, topic, proactive) {
  const id = role.id;
  const name = k => k ? roles.find(r => r.id === k)?.name : '我';
  const [mood] = feeling(room,id);
  const notes = [];
  if (mood !== '平静') notes.push('此刻' + mood);
  if (peer != null && peer !== id && name(peer)) {
    const {origin, metrics:m, count} = outlook(room,id,peer);
    if (origin) notes.push('和' + name(peer) + '的过去是' + origin.category + ' ' + brief(origin.text));
    if (origin || count >= 3) {
      const impression = [m.熟悉度 >= 50 && '熟悉', m.好感度 >= 65 && '亲近', m.信任度 >= 60 && '信任',
        m.默契度 >= 45 && '默契', m.竞争意识 >= 30 && '较劲', m.好感度 < 42 && '疏远'].filter(Boolean);
      if (impression.length) notes.push('对' + name(peer) + '有些' + impression.join('、'));
    }
  }
  const events = memories(room,id);
  const story = events.find(e => e.f.scope === 'story');
  const terms = new Set(topic.match(/[a-z0-9]+|[\u4e00-\u9fff]{2}/gi) ?? []);
  const related = text => [...terms].some(w => text.includes(w));
  const eligible = events.filter(e => e.f.scope !== 'story' && name(e.other));
  const event = eligible.find(e => related(e.f.text)) ?? eligible.find(e => e.other === peer && e.f.scope === 'episode')
    ?? eligible.find(e => proactive || (e.other === peer && /之前|还记得|上次|那次|以前/.test(topic)));
  if (story && (proactive || /近况|最近|上次|后来|今天|昨天|日常|生活/.test(topic) || related(story.f.text)))
    notes.push('虚构日常 ' + new Date(story.f.time).toLocaleDateString('zh-CN') + ' ' + brief(story.f.text));
  if (event) notes.push('和' + name(event.other) + '的' + event.title + '，' +
    (event.f.scope === 'episode' ? '' : name(event.f.owner) + '说「') + brief(event.f.text) + (event.f.scope === 'episode' ? '' : '」'));
  return notes.length ? '仅在相关时参考，勿照念。' + notes.join('。') : '';
}
