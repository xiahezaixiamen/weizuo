// Public history stays in the chat. Older excerpts are selected locally for each topic.
const RECENT = 24;
const important = /决定|约好|确定|改成|改为|预算|截止|记住|喜欢|偏好|不想|不要|必须|以后|最终|就选|定了/;

export function terms(text) {
  const words = text.toLowerCase().matchAll(/[a-z0-9]+|(?=(\p{Script=Han}{2}))/gu);
  return new Set(Array.from(words, (match) => match[1] || match[0]));
}

function excerpt(text, keywords) {
  if (text.length <= 160) return text;
  // Keep the passage that matched, even if it's buried in a long message.
  const lower = text.toLowerCase();
  let focus = text.search(important);
  let longest = 0;
  for (const word of keywords) {
    if (word.length <= longest) continue;
    const index = lower.indexOf(word);
    if (index < 0) continue;
    focus = index;
    longest = word.length;
  }
  const start = Math.max(0, Math.min(focus - 55, text.length - 158));
  return (start ? '…' : '') + text.slice(start, start + 158) + (start + 158 < text.length ? '…' : '');
}

const indexCache = new WeakMap();
function indexedWords(message) {
  const old=indexCache.get(message);
  if (old?.text===message.text) return old.words;
  const words=Array.from(terms(message.text));
  indexCache.set(message,{text:message.text,words});
  return words;
}

export function historyFor(messages, topic) {
  const recent = messages.slice(-RECENT).map(({name, text, replyTo, delivery}) => ({name, text, replyTo, delivery}));
  const older = messages.slice(0, -RECENT);
  if (!older.length) return {recent, summary: []};

  const keywords = terms(topic + ' ' + messages.at(-1).text);
  const ranked = older.map((message, index) => {
    const {name,text}=message;
    const matches = indexedWords(message).filter((word) => keywords.has(word)).length;
    const score = Math.min(8, matches) + (name === '我' ? 2 : 0) + (important.test(text) ? 3 : 0);
    return {index, score, relevant:matches > 0 || important.test(text)};
  }).filter(item => item.relevant);
  const keep = new Set([0, older.length - 1]);
  for (const {index} of ranked.sort((a, b) => b.score - a.score || b.index - a.index)) {
    if (keep.size >= 12) break;
    keep.add(index);
  }
  const summary = [...keep].sort((a, b) => a - b).map((index) => {
    const {name, text} = older[index];
    return {name, text: excerpt(text, keywords)};
  });
  return {recent, summary};
}

// Never let the model write an invented fact, private attachment or another member's
// words to a role's notebook. Automatic entries have to be verbatim user excerpts.
export function appendNote(notes, quote, userText) {
  if (!quote || quote.length > 120 || /[\r\n]/.test(quote) || !userText.includes(quote)) return notes;
  const lines = notes.split('\n').filter(Boolean);
  if (lines.includes(quote)) return notes;
  lines.push(quote);
  while (lines.join('\n').length > 1200) lines.shift();
  return lines.join('\n');
}

export function readDecision(content) {
  const raw = content.replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1').trim();
  // Plain prose still works with models that ignore the requested envelope.
  if (!raw.startsWith('{')) return {text: content};
  let decision;
  try {
    decision = JSON.parse(raw);
  } catch {
    throw new Error('回复格式不完整，请重新发送。');
  }
  if (typeof decision.text !== 'string') throw new Error('未收到有效的发言内容。');
  const field = (name) => typeof decision[name] === 'string' ? decision[name].trim() : '';
  return {text: field('text'), replyTo: field('replyTo'), next: field('next'), remember: field('remember'),
    stance: field('stance'), mood: field('mood'), delivery: field('delivery') === 'voice' ? 'voice' : 'text',
    life: field('life'), quote: field('quote').slice(0,80), like: decision.like === true,
    privateToUser:field('privateToUser').slice(0,2000),wait: decision.waitForHuman === true, end: decision.end === true};
}

function addressedByName(roles, text) {
  return roles.find(({name}) => text.includes('@' + name) || text.includes('＠' + name)
    || (text.startsWith(name) && /^[，,、：:\s你呢]/u.test(text.slice(name.length))));
}

// A follow-up to a single speaker keeps the floor. Never infer an addressee
// from the last message alone after a multi-person exchange.
export function continuation(roles, messages, text) {
  const lastUser = messages.findLastIndex(m => m.name === '我');
  const replies = messages.slice(lastUser + 1).filter(m => m.roleId && !m.proactive);
  if (!replies.length || text.length > 90 || /换个|新话题|大家|各位|你们|另外一|^对了/.test(text)) return;
  const query = terms(text);
  if (/刚才|提到|说的|那个|这个|方案|[？?]/.test(text)) {
    const hits = new Set(replies.filter(m => indexedWords(m).filter(w => query.has(w)).length >= 2)
      .map(m => m.roleId));
    if (hits.size === 1) return roles.find(r => hits.has(r.id));
  }
  if (new Set(replies.map(m => m.roleId)).size !== 1) return;
  if (/^(那|嗯|行|好|对|可以|继续|为什么|展开|你说|还有呢|具体|比如|怎么|弄一个|来一个|说说|再|能否|请细说)|是不是|怎么办|贵吗|你刚才|你觉得|[吗呢么][？?]?$/.test(text)) {
    return roles.find(r => r.id === replies[0].roleId);
  }
}

function leastRecent(roles, messages, acquainted) {
  const recent = messages.slice(-RECENT).map((message) => message.name);
  const score = role => recent.lastIndexOf(role.name) - ((role.traits?.initiative ?? 50) + (role.energy ?? 0) - 50) / 20;
  // Give an unconnected member a chance when the floor is open. No extra calls.
  const newVoices = acquainted?.size ? roles.filter(r => !acquainted.has(r.id) && !recent.includes(r.name)) : [];
  return (newVoices.length ? newVoices : [...roles]).sort((a, b) => score(a) - score(b))[0];
}

// One call at a time. A speaker can invite a peer, including someone who already
// spoke. Only the local scheduler can grant a turn, and silence never creates a post.
export async function runChat(roles, messages, {directed, discuss, single, acquainted}, speak) {
  const required = directed ? [...roles] : [];
  const counts = new Map();
  const passed = new Set();
  const limit = discuss ? Math.max(8, required.length + 1) : directed ? required.length : single ? 1 : 5;
  const eligible = (role) => !passed.has(role) && (counts.get(role) ?? 0) < (discuss ? 3 : 2);
  const text = messages.at(-1).text;
  let next = addressedByName(roles, text);
  let last;
  let sent = 0;
  let quiet = 0;
  while (sent < limit && quiet < (discuss ? 2 : 1)) {
    const candidates = roles.filter((role) => role !== last && eligible(role));
    const addressed = required.shift();
    const role = addressed ?? (candidates.includes(next) ? next : leastRecent(candidates, messages, sent === 1 ? acquainted : null));
    if (!role) break;
    const peers = roles.filter((item) => item !== role && eligible(item));
    const result = await speak(role, messages.at(-1), {
      mandatory: Boolean(addressed) || !sent, discuss,
      peers: peers.map(({name, title}) => ({name, title}))
    });
    if (!result) break; // cancelled or stopped
    if (result.failed) {
      passed.add(role);
      next = undefined;
      if ((single && !directed) || (directed && !required.length) || (!directed && passed.size >= 2)) break;
      continue;
    }
    next = peers.find((item) => item.name === result.next) ?? addressedByName(peers, result.text);
    if (!result.text) {
      passed.add(role);
      quiet++;
      continue;
    }
    counts.set(role, (counts.get(role) ?? 0) + 1);
    sent++;
    last = role;
    quiet = 0;
    if (!discuss && !required.length && !next && result.end) break;
    // Let a second member independently decide whether to add something. In
    // discussion mode give one more member a chance to respond to that exchange.
    if (!required.length && !next && sent >= (discuss ? 3 : 2)) break;
  }
}
