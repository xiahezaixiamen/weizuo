import {store as localStorage} from './database.js';
import {socialMemory} from './relations.js?v=20261212-life';
import {expandHistory} from './storage.js';

export const uid = () => crypto.randomUUID();
export const historyKey = id => id === 'legacy' ? 'weizuo.chat' : 'weizuo.chat.' + id;
export const notebookKey = id => 'weizuo.notebooks.' + id;
export const read = (key, fallback) => {
  const value=JSON.parse(localStorage.getItem(key)) ?? fallback;
  return key.startsWith('weizuo.chat') ? expandHistory(value) : value;
};
export const modes = {natural: '自然接话', discuss: '深入讨论', single: '一人回应'};
export const stances = ['认同', '补充', '质疑', '修正', '交流'];
export const moods = ['自然', '轻快', '温柔', '沉稳'];
export const traits = {initiative: '主动程度', detail: '表达欲望', empathy: '情绪敏感度', challenge: '反驳倾向'};

export function newRoom(name, members, id = uid()) {
  return {id, name, members, rules: '', mode: 'natural', facts: [], privateNotes: {}, omitted: {}};
}

// Only update in-memory state after every durable write has succeeded.
export function commit(entries) {
  const old = [];
  try {
    for (const [key, value] of entries) {
      const previous = localStorage.getItem(key);
      localStorage.setItem(key, JSON.stringify(value));
      old.push([key, previous]);
    }
  } catch (error) {
    for (const [key, value] of old.reverse()) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
    throw error;
  }
}

export function fact(scope, text, owner, source, other, category) {
  return {id: uid(), scope, text, time: Date.now(), owner, source, other, category, revisions: []};
}

export function relationOf(room, speaker, target, message, stance, source) {
  if (!target || !speaker || speaker.id === target.id || !room.members.includes(speaker.id) || !room.members.includes(target.id)) return;
  const category = stances.includes(stance) ? stance : '交流';
  return fact('relation', message.text.slice(0, 140), speaker.id, source, target.id, category);
}

function keywords(text) {
  return new Set([...text.toLowerCase().matchAll(/[a-z0-9]+|(?=(\p{Script=Han}{2}))/gu)].map(m => m[1] || m[0]));
}

export function roomHistory(room, chats, liveId, liveMessages, starts = {}) {
  const allowed = new Set(chats.filter(c => c.roomId === room.id).map(c => c.id));
  const histories = new Map();
  return id => {
    if (!allowed.has(id)) return [];
    if (!histories.has(id)) {
      let messages;
      try {
        messages = id === liveId ? liveMessages : read(historyKey(id), []);
      } catch {
        // An unreadable older chat must not interrupt a new conversation.
        messages = [];
      }
      // Keep source indexes intact without modifying the open conversation.
      const cut = Math.max(starts[id] || 0, room.topics?.[id]?.at(-1)?.at || 0);
      if (cut || room.omitted[id]?.length) {
        messages = messages.slice();
        messages.fill(null,0,cut);
        for (const i of room.omitted[id] ?? []) messages[i] = null;
      }
      histories.set(id, messages);
    }
    return histories.get(id);
  };
}

export function recall(room, role, members, topic, chatId, targetId, history, proactive=false) {
  const words = keywords(topic);
  const score = text => [...keywords(text)].filter(w => words.has(w)).length;
  const ranked = room.facts.filter(f => f.scope === 'room'
    || (f.scope === 'user' ? f.audience.includes(role.id) : f.scope === 'role' && f.owner === role.id))
    .map(f => ({f, score:score(f.text)}))
    .filter(({f,score}) => (!proactive || f.scope==='room') && (score>0 ||
      !proactive && /记得|以前|之前|还记|上次|约定|确认|[换新].{0,3}会话|什么|偏好|回顾/.test(topic)))
    .map(({f,score})=>({f,score:score+(f.source?.chat===chatId ? 1 : 0)}))
    .sort((a, b) => b.score - a.score || b.f.time - a.f.time);
  const peers = socialMemory(room, role, members, topic, targetId, score, history);
  return ranked.slice(0, 6 - peers.length).map(({f}) => ({
    范围: {room: '房间共识', user: '用户授权', role: '个人摘记'}[f.scope], 内容: f.text
  })).concat(peers);
}

// An omission applies to historical message positions only. A new user statement
// with the same words remains a new source. Raw history and logs remain intact.
export function visibleHistory(room, chatId, messages) {
  const hidden = new Set(room.omitted[chatId]);
  return hidden.size ? messages.filter((_, index) => !hidden.has(index)) : messages;
}

export function revise(room, original, replacement, items) {
  const updated = structuredClone(room);
  const writes = [];
  // Changing the audience or the label alone must not erase unrelated records.
  if (replacement?.text === original.text && replacement.category === original.category) {
    const entry = updated.facts.find(f => f.id === original.id);
    Object.assign(entry, replacement);
    return {updated, writes};
  }
  const keys = [original.text, ...original.revisions.map(r => r.text)].filter(Boolean);
  const matches = text => keys.some(k => text === k || (k.length >= 4 && text.includes(k)));
  if (original.scope !== 'relation') {
    for (const chat of items.filter(c => c.roomId === room.id)) {
      const history = read(historyKey(chat.id), []);
      const removed = new Set(updated.omitted[chat.id]);
      history.forEach((m, index) => {
        const source = original.source?.chat === chat.id && original.source.index === index;
        if (matches(m.text) || (source && keys.some(k => m.text.includes(k)))) removed.add(index);
      });
      if (removed.size) updated.omitted[chat.id] = [...removed];
      const notes = read(notebookKey(chat.id), {});
      let changed = false;
      for (const book of Object.values(notes)) {
        const filtered = book.text.split('\n').filter(line => !matches(line)).join('\n');
        if (book.text !== filtered) {
          book.text = filtered;
          changed = true;
        }
      }
      if (changed) writes.push([notebookKey(chat.id), notes]);
    }
  }
  updated.facts = updated.facts.filter(f => {
    if (f.id === original.id) return false;
    if (original.scope === 'relation') return true;
    return !matches(f.text);
  });
  if (replacement) {
    updated.facts.push({...original, ...replacement, time: Date.now(),
      revisions: [...original.revisions, {text: original.text, time: original.time, category: original.category}]});
  }
  return {updated, writes};
}

export function personaDetails(role) {
  return [
    role.background && '虚构背景：' + role.background,
    role.nickname && '对用户的称呼：' + role.nickname,
    role.traits && '性格倾向（0 至 100）：' + Object.entries(traits).map(([key, label]) => label + ' ' + role.traits[key]).join('，')
      + '。按主动程度决定是否接话，按表达欲望控制详略，按敏感度照顾情绪，按反驳倾向提出有根据的异议。'
  ].filter(Boolean).join('\n');
}
