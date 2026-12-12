// One source of truth for the graph, timeline, chat notices and speakers. Nothing here is stored:
// editing, forgetting or removing a source chat must also change the relationship.
const windowSize = 8;
const windowAt = (events, end) => events.slice(Math.max(0, end - windowSize), end);
const timeOf = f => f.revisions?.[0]?.time ?? f.time;
const short = (s, max) => s.length > max ? s.slice(0, max - 1) + '…' : s;

export function relationships(room, speaker) {
  const active = new Set(room.members);
  const pairs = new Map();
  for (const f of room.facts) {
    if (f.scope !== 'relation' || f.owner === f.other || !active.has(f.owner) || !active.has(f.other)) continue;
    if (speaker && f.owner !== speaker && f.other !== speaker) continue;
    const [a, b] = [f.owner, f.other].sort();
    const key = a + '/' + b;
    if (!pairs.has(key)) pairs.set(key, {key, a, b, events: []});
    pairs.get(key).events.push(f);
  }
  return [...pairs.values()].map(describe).sort((a, b) => b.last - a.last);
}

// Once a full window exists, ignore a single borderline reversal. A second
// consistent window confirms it. Both the notices and the graph use this rule.
function stableState(events, end) {
  const state = classify(windowAt(events, end));
  if (end <= windowSize) return state;
  const prev = classify(windowAt(events,end-1));
  if (prev.label === state.label || prev.kind === 'neutral' || state.kind !== 'neutral') return state;
  const earlier = classify(windowAt(events,end-2));
  return earlier.label === prev.label ? {...state, label:prev.label, kind:prev.kind} : state;
}

function describe(pair) {
  const events = pair.events.sort((a, b) => timeOf(a) - timeOf(b));
  const recent = events.slice(-windowSize);
  return {...pair, recent, ...stableState(events,events.length), last: timeOf(events.at(-1))};
}

function classify(recent) {
  const count = recent.length;
  const support = recent.filter(f => f.category === '认同' || f.category === '补充').length;
  const challenges = recent.filter(f => f.category === '质疑');
  const opposed = challenges.length;
  const mutual = new Set(challenges.map(f => f.owner)).size === 2;
  let kind = 'neutral';
  let label = count < 3 ? '初识' : count < 6 ? '逐渐熟悉' : '彼此熟悉';
  if (support >= 3 && support / count >= 0.6) {
    kind = 'team';
    label = support >= 5 ? '默契搭档' : '渐有默契';
  } else if (opposed >= 3 && opposed / count >= 0.5 && opposed > support) {
    kind = 'debate';
    label = mutual ? '良性竞争' : '常有分歧';
  } else if (opposed >= 2 && support >= 2) {
    label = '求同存异';
  }
  return {support, opposed, kind, label};
}

// Replay the same rolling window at each interaction, keeping only transitions.
// Corrections belong at the original interaction time, not the time of the edit.
export function relationshipHistory(pairs, include) {
  const changes = [];
  for (const {key, a, b, events} of pairs) {
    for (let i = 0; i < events.length; i++) {
      const fact = events[i];
      if (include && !include(fact)) continue;
      // A change in this chat may follow an interaction in a different chat.
      const from = i ? stableState(events, i).label : '';
      const state = stableState(events, i + 1);
      if (state.label === from) continue;
      changes.push({key, a, b, from, ...state, count: Math.min(i+1,windowSize), fact, time: timeOf(fact)});
    }
  }
  return changes.reverse().sort((a, b) => b.time - a.time);
}

// Only match explicit first-person declarations in public speech. Keep the wording
// (including negations) and avoid turning a question or attributed quote into a trait.
function learn(profile, text) {
  for (const part of text.split(/(?<=[。！？!?\n])/u)) {
    const line = part.trim();
    if (!line || /[?？“”「」『』"：:]/u.test(line)) continue;
    const self = line.replace(/^我(?:自己|个人|平时|通常|其实|一直|也|还是|比较|特别|向来|一向|更|最|不太|不|很|倒是|有点){0,3}/u, '');
    if (self === line) continue;
    if (/^(喜欢|偏爱|偏好|讨厌|爱|在意|看重|宁愿)/u.test(self)) profile.偏好 ??= short(line, 40);
    else if (/^(性格|慢热|内向|外向|急性子|怕生|谨慎|直率|是个|是一个)/u.test(self)) profile.自述 ??= short(line, 40);
    else if (/^(习惯|擅长|容易|倾向|做事|会先)/u.test(self)) profile.习惯 ??= short(line, 40);
  }
}

// A member's opening statement may have been answered before they ever spoke
// back. Recover it by ID, never by nickname. Other replies have their own
// editable facts and must not reappear through an old, uncorrected transcript.
function opening(f, history) {
  if (!f.source) return;
  const messages = history(f.source.chat);
  if (messages[f.source.index]?.roleId !== f.owner) return;
  for (let i = f.source.index - 1; i >= Math.max(0, f.source.index - 24); i--) {
    const m = messages[i];
    if (m?.roleId !== f.other) continue;
    if (m.replyTo === '我') return m.text;
    break;
  }
}

export function impression(pair, id, history) {
  const profile = {};
  const replies = pair.recent.filter(f => f.owner === id);
  for (const [category, style] of [['质疑','常提出不同意见'], ['补充','常补充细节'], ['认同','常表示认同'], ['修正','会主动修正看法']]) {
    const n = replies.filter(f => f.category === category).length;
    if (n >= 2 && n > replies.length / 2) profile.接话 = style;
  }
  for (let i = pair.events.length - 1; i >= 0; i--) {
    const f = pair.events[i];
    const text = f.owner === id ? f.text : opening(f, history);
    if (text) learn(profile, text);
    if (profile.偏好 && profile.习惯 && profile.自述) break;
  }
  return profile;
}

// Prefer a disagreement about this topic, breaking ties by recency.
export function disputeFor(pair, score = () => 0) {
  let best, bestScore = -1;
  for (const f of pair.events) {
    if (f.category !== '质疑') continue;
    const n = score(f.text);
    if (n >= bestScore) { best = f; bestScore = n; }
  }
  return best;
}

export function socialMemory(room, role, members, topic, targetId, score, history) {
  const names = new Map(members.map(r => [r.id, r.name]));
  const pairs = relationships(room, role.id);
  const ranked = pairs.map(pair => {
    const id = pair.a === role.id ? pair.b : pair.a;
    const name = names.get(id);
    const match = pair.recent.reduce((best, f) => Math.max(best, score(f.text)), 0);
    return {id, name, pair, rank: id === targetId ? 100 : topic.includes(name) ? 50 : Math.min(match, 40)};
  }).sort((a, b) => b.rank - a.rank || b.pair.last - a.pair.last);
  const notes = [];
  if (targetId && targetId !== role.id && names.has(targetId) && !ranked.some(p => p.id === targetId)) {
    notes.push({互动对象: names.get(targetId), 相处: '还没直接聊过，先从眼前的话题接起'});
  }
  for (const {id, name, pair, rank} of ranked) {
    if (notes.length >= 2 || (!rank && notes.length)) break;
    const row = {互动对象: name, 相处: pair.label, ...impression(pair, id, history)};
    const disagreement = disputeFor(pair, score);
    if (disagreement) row.曾有分歧 = (disagreement.owner === id ? '对方' : '你') + '说过「' + short(disagreement.text, 48) + '」';
    if (!row.曾有分歧 && !row.偏好 && !row.习惯 && !row.自述) {
      const latest = pair.events.at(-1);
      row.上次交流 = (latest.owner === id ? '对方' : '你') + '说过「' + short(latest.text, 40) + '」';
    }
    notes.push(row);
  }
  return notes;
}
