// The source file and account labels live only in the import dialog.
const day = String.raw`\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?`;
const clock = String.raw`\d{1,2}:\d{2}(?::\d{2})?`;
const stamp = '(?:' + day + '[ T]+)?' + clock;
const leading = new RegExp('^\\[?(' + stamp + ')\\]?\\s+(.+)$');
const trailing = new RegExp('^(.{1,90}?)\\s+\\[?(' + stamp + ')\\]?(?:[：:]\\s*(.*))?$');
const justDate = new RegExp('^\\[?(' + day + '(?:[ T]+' + clock + ')?|' + clock + ')\\]?$');
const speaker = /^([^:：\n]{1,90})[：:]\s*(.*)$/;
const attachment = /^(?:[\[【](?:图片|语音|视频|动画表情|表情|文件|位置|转账|红包|通话|链接|系统消息)(?:[:： ].*)?[\]】]|(?:你|对方|.+?)撤回了一条消息|<\?xml\b|<(?:msg|appmsg)\b)/i;

function when(value) {
  const raw = String(value ?? '').trim();
  if (/^\d{10}(?:\d{3})?$/.test(raw)) {
    const t = Number(raw) * (raw.length === 10 ? 1000 : 1) + 8 * 3600000;
    return new Date(t).toISOString().slice(0,19).replace('T',' ');
  }
  const parts = raw.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d\d)(:\d\d)?)?/);
  if (!parts) return /^\d{1,2}:\d\d(:\d\d)?$/.test(raw) ? raw : '';
  return parts[1] + '-' + parts[2].padStart(2,'0') + '-' + parts[3].padStart(2,'0') +
    (parts[4] ? ' ' + parts[4].padStart(2,'0') + ':' + parts[5] + (parts[6] ?? '') : '');
}

function parseText(text, add) {
  let current, date = '', pending = '';
  function flush() {
    if (current) add(current.name, current.lines.join('\n'), current.time, current.id);
    current = null;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^(?:#{1,6}|[-*>])\s+/,'').replace(/\*\*/g,'').trim();
    if (!line || /^[-=]{4,}$/.test(line)) continue;
    if (/^(?:消息记录|消息分组|消息对象|导出时间|会话名称|聊天记录)\s*[:：（(]/.test(line)) { flush(); continue; }
    const solo = line.match(justDate);
    if (solo) {
      flush();
      pending = when(solo[1]);
      if (pending.includes('-')) date = pending.slice(0,10);
      continue;
    }
    const before = line.match(leading);
    const after = !before && line.match(trailing);
    // A timestamped export can contain arbitrary colons in a multi-line body.
    if (!before && !after && current?.stamped) { current.lines.push(raw.trim()); continue; }
    const label = before ? before[2] : after ? after[1] : line;
    const pair = label.match(speaker);
    if (before || after || pair) {
      flush();
      let name = (pair?.[1] ?? label).trim();
      const account = name.match(/\s*[（(<](\d{5,}|[^<>()（）\s]+@[^<>()（）\s]+)[）)>]$/);
      if (account && name !== account[0]) name = name.slice(0,-account[0].length).trim();
      const time = when(before?.[1] ?? after?.[2] ?? pending);
      if (time.includes('-')) date = time.slice(0,10);
      current = {name, id:account?.[1], stamped:!!(before || after),
        time: date && time && !time.includes('-') ? date + ' ' + time : time,
        lines: [after?.[3] ?? pair?.[2] ?? '']};
      pending = '';
    } else if (current) current.lines.push(raw.trim());
  }
  flush();
}

function body(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(body).join('');
  if (!value || typeof value !== 'object') return '';
  return body(value.text ?? value.data?.text ?? value.textElement?.content ?? value.content);
}

function parseObjects(data, add) {
  const root = data?.data && !Array.isArray(data.data) ? data.data : data;
  const rows = Array.isArray(root) ? root : root?.messages ?? root?.records ?? root?.msgs ??
    root?.chat_history ?? root?.list ?? root?.data ?? root?.Messages;
  if (!Array.isArray(rows)) throw new Error('未找到消息列表。请选择含 messages 数组或逐条消息的文件。');
  const header = Array.isArray(root) ? rows.find(r => r?._type === 'header') : root;
  const names = new Map();
  for (const m of header?.members ?? []) names.set(String(m.platformId), m.groupNickname || m.accountName);
  const owner = String(header?.meta?.ownerId ?? '');
  for (const r of rows) {
    if (!r || typeof r !== 'object' || r._type === 'header') continue;
    if (r._type === 'member') { names.set(String(r.platformId), r.groupNickname || r.accountName); continue; }
    const s = r.sender;
    const exported = 'sender_username' in r || 'type_code' in r || !!header?.sender_resolution_counts;
    if (exported && (s === '未知发送者' || (!r.sender_username && 'sender_username' in r && r.is_self !== true))) {
      add('', ''); continue;
    }
    const id = String(r.sender_username ?? r.senderId ?? r.sender_id ?? r.senderWxid ?? r.senderUsername ?? r.senderUin ??
      s?.uin ?? s?.user_id ?? s?.id ?? s?.platformId ??
      (typeof s === 'string' || typeof s === 'number' ? s : r.StrTalker ?? r.strTalker ?? ''));
    const sent = r.isSend ?? r.isSender ?? r.IsSender ?? r.is_sender ?? r.is_send ?? r.is_self ?? r.是否发送;
    const mine = /^(?:1|true|是)$/i.test(String(sent)) || Boolean(owner && id === owner);
    const name = names.get(id) || r.groupNickname || r.accountName || r.senderDisplayName || r.senderName || r.senderNameStr ||
      r.sender_name || r.senderNickname || r.senderNick || s?.card || s?.nickname || s?.name ||
      r.nickname || r.NickName || r.Remark || r.name || (typeof s === 'string' ? s : '') || r.from || r.发送者 || r.昵称 || id || (sent != null ? '对方' : '');
    if (id && name) names.set(id, name);
    const value = r.StrContent ?? r.strContent ?? r.content ?? r.text ?? r.message ?? r.msg ?? r.elements ?? r.内容 ?? r.消息内容;
    const kind = r.type_code ?? r.localType ?? r.Type ?? r.type ?? r.msgType;
    const media = ((exported || (r.IsSender != null && r.StrContent != null)) &&
      kind != null && !['1','文本','文字','text'].includes(String(kind))) ||
      (header?.chatlab && kind != null && ![0, '0', 'text'].includes(kind)) ||
      /^(?:image|video|file|audio|voice|system|10000|10002|34|43|47|49)$/i.test(String(kind));
    add(mine ? '我' : name, media ? '' : body(value), r.timestamp ?? r.createTime ?? r.CreateTime ??
      r.create_time ?? r.msgTime ?? r.time ?? r.datetime ?? r.StrTime ?? r.时间, mine ? '' : id);
  }
}

function csv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (c === '"' && quoted && text[i+1] === '"') { field += '"'; i++; }
    else if (c === '"') quoted = !quoted;
    else if (!quoted && (c === ',' || c === '\n')) {
      row.push(field.trim()); field = '';
      if (c === '\n') { if (row.some(Boolean)) rows.push(row); row = []; }
    } else field += c;
  }
  if (quoted) throw new Error('CSV 引号不完整，请检查文件。');
  const headers = rows.shift() ?? [];
  return rows.map(values => Object.fromEntries(headers.map((key,i) => [key, values[i]])));
}

export const supportedTranscript = name => /\.(?:txt|md|markdown|jsonl?|csv)$/i.test(name);

export async function readTranscript(file, solo = false) {
  if (/^all_chats_index\.json$/i.test(file.name)) throw new Error('请打开单个联系人的目录，选择 chat_full_parsed.json。');
  if (!supportedTranscript(file.name)) throw new Error('请选择 TXT、MD、JSON、JSONL 或 CSV 格式的聊天记录。');
  if (file.size > 32 * 1024 * 1024) throw new Error('单份文件请控制在 32 MB 内，可按月份拆分后分次追加。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  let text;
  try { text = new TextDecoder(encoding,{fatal:true}).decode(bytes); }
  catch { text = new TextDecoder('gb18030').decode(bytes); }
  if (text.includes('\0')) throw new Error('无法读取二进制备份，请先导出可阅读的聊天文本。');
  const rows = [], participants = new Map(), counts = new Map();
  let skipped = 0;
  function add(who, value, time, senderId) {
    const label = String(who ?? '').trim();
    const content = String(value ?? '').trim();
    if (!label || label.length > 100 || !content || attachment.test(content) ||
        /^(?:系统消息|系统通知|微信团队|系统)$/.test(label)) { skipped++; return; }
    const key = senderId ? 'id:' + senderId : 'name:' + label;
    if (!participants.has(key)) {
      let name = label;
      for (let n = 2; counts.has(name); n++) name = label + ' · ' + n;
      participants.set(key,name);
    }
    const name = participants.get(key);
    counts.set(name, (counts.get(name) ?? 0) + 1);
    rows.push({who:name, time:when(time), text:content});
  }
  try {
    if (solo) {
      for (const line of text.split(/\r?\n/)) if (line.trim()) add('对方',line);
    } else if (/\.json$/i.test(file.name)) parseObjects(JSON.parse(text), add);
    else if (/\.jsonl$/i.test(file.name)) parseObjects(text.split(/\r?\n/).filter(s => s.trim()).map(s => JSON.parse(s)), add);
    else if (/\.csv$/i.test(file.name)) parseObjects(csv(text), add);
    else parseText(text,add);
  } catch (e) {
    if (e instanceof SyntaxError) throw new Error('无法解析 JSON，请检查文件是否完整，逐行记录请使用 .jsonl 后缀。');
    throw e;
  }
  if (solo && !rows.length) throw new Error('请粘贴对方的文字消息，每行一条。');
  if (!solo && counts.size < 2) throw new Error('没能识别出双方的文字消息。请检查姓名、时间和消息格式，或参考下方示例。');
  if (rows.every(r => r.time.includes('-'))) rows.sort((a,b) => a.time < b.time ? -1 : a.time > b.time ? 1 : 0);
  return {rows, counts, skipped, solo, fileId:fingerprint(solo ? 'solo\n'+text : text)};
}

export function redact(text, hidden = []) {
  let result = text.replace(/(?:https?:\/\/|www\.)[^\s，。！？]+/ig,'[链接]')
    .replace(/[\w.+-]{1,128}@[\w.-]+\.[a-z]{2,}/ig,'[邮箱]')
    .replace(/\bwxid_[\w-]+/ig,'[微信号]')
    .replace(/(?:\+?86[ -]?)?1[3-9]\d(?:[ -]?\d){8}|\d{6,}[Xx]?/g,'[号码]');
  for (const word of hidden) if (word) result = result.replaceAll(word,'[已隐藏]');
  return result;
}

// Compact fingerprints for incremental imports. No sender names or message bodies in the index.
function fingerprint(value) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return (a >>> 0).toString(36).padStart(7,'0') + (b >>> 0).toString(36).padStart(7,'0');
}

export function selectRows(rows, me, other, seen, start, end, hidden) {
  const known = new Set(seen?.match(/.{14}/g)), occurrences = new Map();
  const messages = [];
  let duplicates = 0;
  for (const row of rows) {
    if (row.who !== me && row.who !== other) continue;
    const date = row.time.slice(0,10);
    if ((start || end) && (!date.includes('-') || (start && date < start) || (end && date > end))) continue;
    const who = row.who === other ? '对方' : '我';
    const raw = who + '\n' + row.time + '\n' + row.text;
    // Repeated undated texts (e.g. multiple “嗯”) can be distinct utterances.
    const n = row.time.includes('-') && row.time.includes(':') ? 0 : (occurrences.get(raw) ?? 0) + 1;
    if (n) occurrences.set(raw,n);
    const hash = fingerprint(n + raw);
    if (known.has(hash)) { duplicates++; continue; }
    known.add(hash);
    messages.push({hash, who, time:row.time, text:redact(row.text,hidden), original:row});
  }
  return {messages, duplicates};
}

export function batches(messages) {
  const groups = [];
  let current = [], length = 0, priorDate = '';
  for (const m of messages) {
    const date = m.time.slice(0,10);
    const pieces = m.text.match(/[\s\S]{1,10000}/gu);
    for (const piece of pieces) {
      const line = JSON.stringify([m.time,m.who,piece]);
      if (length && (length + line.length > 14000 || (length > 8000 && priorDate !== date))) {
        groups.push(current.join('\n')); current = []; length = 0;
      }
      current.push(line); length += line.length + 1;
      priorDate = date;
    }
  }
  if (current.length) groups.push(current.join('\n'));
  return groups;
}
