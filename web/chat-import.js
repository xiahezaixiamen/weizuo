import {readTranscript, supportedTranscript, selectRows, batches, redact} from './transcript.js?v=20261214-folder';
import {sections, archiveInput, readResult, estimate, jobId, downloadArchive, archiveContext, archiveStatus} from './role-archive.js?v=20261214-archive';
import {requestAllowance, yuan} from './billing.js?v=20261212-pace';
import {postgres,memoryRequest} from './database.js';
import {expandProfile} from './storage.js';

const $ = id => document.getElementById(id);
const dialog = $('chat-import');
const perPage = 12;
let ctx, source, profile, draft, documents, current, checkpoint, roleName, plan, generation = 0;
let running = false, pause = false, changed = false, page = 0, selection, hidden;

let target, localOnly = false, progressTimer;
async function refreshMemory(scope = target, message = '') {
  clearTimeout(progressTimer);
  if (!scope || !$('local-memory').open) return;
  try {
    const info = await memoryRequest('status',scope);
    if (scope !== target) return;
    $('memory-enable').checked = info.enabled;
    $('memory-enable').disabled = $('memory-clear').disabled = !info.records;
    $('memory-state').textContent = message + info.records + ' 条记录 · 已索引 ' + info.ready + ' / ' + info.parts +
      ' 段' + (info.failed ? ' · 模型暂不可用，正在重试' : '');
    if (info.ready < info.parts && $('profile').open)
      progressTimer = setTimeout(()=>refreshMemory(scope),2500);
  } catch (e) { if (scope === target) $('memory-state').textContent = e.message; }
}

async function saveOriginals() {
  const scope = target;
  const rows = selection?.messages.filter(m=>!m.original.excluded);
  if (running || !scope || !localOnly || !rows?.length) return;
  const raw = $('memory-raw').checked;
  const controls = [...$('import-check').querySelectorAll('button,input,select')].filter(el=>!el.disabled);
  controls.forEach(el=>el.disabled=true);
  running = true;
  let added = 0;
  try {
    for (let start=0; start<rows.length; start+=400) {
      const batch = rows.slice(start,start+400).map(({hash,who,time,text,original})=>
        ({hash,who,time,text,raw:raw ? original.text : text}));
      const info = await memoryRequest('import',{...scope,rows:batch});
      added += info.added;
      $('memory-save').textContent = '已处理 ' + Math.min(start+400,rows.length) + ' / ' + rows.length;
    }
    dialog.close();
    refreshMemory(scope,'新增 ' + added + ' 条，跳过重复 ' + (rows.length-added) + ' 条。');
  } catch (e) { error('已保存 ' + added + ' 条。' + e.message + ' 可重新导入，已保存的记录会跳过。'); }
  finally {
    running = false;
    controls.forEach(el=>el.disabled=false);
    $('memory-save').textContent = '保存到本机并建立索引';
  }
}

function error(text = '') {
  $('import-error').textContent = text;
  if (text) $('import-error').scrollIntoView({block:'nearest'});
}

function show(panel, title) {
  for (const section of dialog.querySelectorAll('section')) section.hidden = section.id !== 'import-' + panel;
  $('import-title').textContent = title;
  error();
  dialog.scrollTop = 0;
}

function savedProgress() {
  try { return JSON.parse(sessionStorage.getItem(checkpoint) ?? 'null'); }
  catch { return null; }
}

function forget() {
  try { sessionStorage.removeItem(checkpoint); } catch { /* Temporary storage disabled. */ }
}

function updateEntry(roleId) {
  const state = $('role-archive-state');
  const {room,selectedChat} = ctx.state();
  state.hidden = !profile && !changed;
  state.textContent = '';
  const save = $('role-form').querySelector('[type=submit]');
  save.textContent = changed ? '保存角色与档案' : '保存角色';
  if (changed) {
    state.textContent = (profile ? '档案待保存。' : '档案待移除。') + '请点下方「保存角色与档案」，直接关闭会放弃本次更改。';
  } else if (profile) {
    const reason = archiveStatus(room,selectedChat,roleId);
    state.textContent = '聊天档案已保存到「' + room.name + '」。' + (reason ? reason + '。' : '群聊和私聊可按话题使用。');
  }
  if (profile) state.textContent += '档案单独保存，不会覆盖人设或长期记忆。';

  $('open-archive').querySelector('span').textContent = changed ?
    (profile ? '查看待保存的聊天档案' : '档案待移除') :
    profile ? '查看或追加聊天档案 · 12 份 MD' : '从聊天记录生成档案 · 微信 / QQ';
}

export function prepareArchive(room, role) {
  target = postgres && role ? {room:room.id,role:role.id} : null;
  $('memory-query').value = $('memory-matches').textContent = '';
  $('local-memory').open = false;
  $('local-memory').hidden = !target;
  $('memory-enable').disabled = $('memory-clear').disabled = true;
  $('memory-enable').checked = false;
  $('memory-state').textContent = '';
  clearTimeout(progressTimer);
  profile = room.chatProfiles?.[role?.id];
  changed = false;
  checkpoint = 'weizuo.archive.' + room.id + '.' + (role?.id ?? 'new');
  updateEntry(role?.id);
}

export function applyArchive(room, id) {
  if (!changed) return;
  if (profile) (room.chatProfiles ??= {})[id] = profile;
  else if (room.chatProfiles) delete room.chatProfiles[id];
}

export function archiveSaved(replaced) {
  if (!changed) return;
  changed = false;
  ctx.report(profile ? '角色和聊天档案已保存到「' + ctx.state().room.name + '」。' : '角色已保存，本房间的聊天档案已移除。');
  forget();
  if (replaced) ctx.clearSnapshots().then(ctx.scheduleBackup);
}

function resetFile() {
  generation++;
  $('transcript').value = $('chat-folder').value = $('paste-text').value = '';
  $('folder-files').replaceChildren();
  $('folder-result').hidden = $('paste-box').hidden = true;
  $('paste-chat').setAttribute('aria-expanded','false');
  $('paste-mode').value = 'both';
  $('paste-mode').onchange();
  $('import-words').value = $('import-start').value = $('import-end').value = '';
  $('import-filter').open = false;
  $('import-me').replaceChildren();
  $('import-other').replaceChildren();
  $('import-preview').replaceChildren();
  setReading(false);
  source = selection = plan = hidden = undefined;
}

function choose() {
  resetFile();
  $('back-archive').hidden = !draft;
  const saved = savedProgress();
  $('import-recovery').hidden = !saved;
  if (saved) $('import-recovery').querySelector('p').textContent =
    '本标签页已暂存 ' + saved.done + ' 段摘要。选回原文件并使用相同筛选可接续，开始另一份分析会替换进度。';
  $('import-purpose').hidden = $('import-analysis-note').hidden = localOnly;
  if (localOnly) {
    $('import-recovery').hidden = true;
    return show('pick','导入聊天原文 · 仅在本机处理');
  }
  show('pick', draft ? '追加同一个人的记录' : '从聊天记录生成档案');
}

function setReading(value) {
  for (const id of ['choose-transcript','check-folder','folder-read','paste-read','paste-chat','paste-text','paste-mode','folder-files']) $(id).disabled = value;
}

function inspectFolder(files) {
  error();
  const options = $('folder-files');
  options.replaceChildren();
  let encrypted = 0, data = 0, attr = false, preferred = 0;
  for (let i=0; i<files.length; i++) {
    const file = files[i];
    if (/^(?:all_chats_index|keys|image_keys)\.json$/i.test(file.name)) continue;
    if (supportedTranscript(file.name)) {
      const option = new Option(file.webkitRelativePath || file.name, String(i));
      if (/^chat_full_parsed\.json$/i.test(file.name)) options.add(option,preferred++);
      else options.add(option);
    }
    else if (/\.enc$/i.test(file.name)) encrypted++;
    else if (/\.dat$/i.test(file.name)) data++;
    else if (/\.attr$/i.test(file.name)) attr = true;
  }
  options.selectedIndex = 0;
  const hint = encrypted || (attr && data)
    ? '发现疑似微信备份分片，无法直接读取。请在微信里查看原对话，必要时先用微信恢复备份，再复制文字。'
    : '请改选文字记录，或从微信复制消息后粘贴。';
  $('folder-note').textContent = '检查了 ' + files.length + ' 个文件，找到 ' + options.length + ' 个候选文件。' +
    (preferred ? '已优先列出 ' + preferred + ' 份微信 JSON，请按联系人目录选择一份，勿重复导入同一对话的 TXT 或 MD。' : options.length ? '请核对文件名，避免导入无关资料。' : hint);
  $('folder-options').hidden = !options.length;
  $('folder-result').hidden = false;
}

async function loadFile(file, solo = false) {
  const task = ++generation;
  error();
  setReading(true);
  try {
    const parsed = await readTranscript(file, solo);
    if (task !== generation) return;
    source = parsed;
    $('paste-text').value = $('chat-folder').value = $('transcript').value = '';
    $('folder-files').replaceChildren();
    $('import-me').parentElement.hidden = solo;
    $('import-other').disabled = solo;
    const saved = savedProgress();
    if (saved?.fileId === source.fileId) {
      for (const index of saved.excluded ?? []) if (source.rows[index]) source.rows[index].excluded = true;
    }
    const people = [...source.counts.keys()].sort((a,b) => source.counts.get(b) - source.counts.get(a));
    const me = people.find(n => /^(?:我|自己|本人|me|self)(?:\s*[（(<].*)?$/i.test(n));
    for (const id of ['import-me','import-other']) {
      const select = $(id);
      select.replaceChildren(new Option('请选择',''), ...people.map(n => new Option(n + ' · ' + source.counts.get(n) + ' 条',n)));
      select.value = id === 'import-me' ? me ?? '' : me && people.length === 2 ? people.find(n => n !== me) : '';
    }
    if (solo) $('import-other').value = '对方';
    $('import-count').textContent = people.length + ' 位发言人 · ' + source.rows.length + ' 条文字' +
      (source.skipped ? ' · 跳过 ' + source.skipped + ' 条无效或非文字消息' : '');
    $('preview-box').querySelector('strong').textContent = localOnly ? '脱敏索引预览' : '发送预览';
    $('memory-choices').hidden = !localOnly;
    $('import-analyze').hidden = $('import-budget').parentElement.hidden = localOnly;
    show('check',localOnly ? '确认本机记录 · 不调用 DeepSeek' : draft ? '核对新增记录' : '你想创建哪个角色？');
    $('import-other').parentElement.firstChild.textContent=localOnly ? '角色对应的发言人' : draft ? '要更新的角色' : '要创建的角色';
    filter();
  } catch (e) {
    if (task === generation) error(e.message);
  } finally {
    if (task === generation) setReading(false);
  }
}

function filter() {
  const me = $('import-me').value, other = $('import-other').value;
  hidden = $('import-words').value.split(/[，,、\n]/).map(v => v.trim()).filter(Boolean);
  roleName = other.replace(/\s*[（(<][^()（）<>]+[）)>]$/,'').replace(/[\s@＠]/g,'').slice(0,12);
  if (/^(?:我|对方|全体|\d+|wxid_.*)$/i.test(roleName)) roleName = '';
  page = 0;
  selection = (source.solo || (me && other && me !== other)) ? selectRows(source.rows,me,other,draft?.seen,
    $('import-start').value,$('import-end').value,hidden) : null;
  preview();
  recalculate();
}

function preview() {
  const list = $('import-preview');
  const rows = selection?.messages ?? [];
  $('preview-box').hidden = !rows.length;
  list.replaceChildren();
  for (const m of rows.slice(page * perPage, (page + 1) * perPage)) {
    const label = ctx.element('label','check'), box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = !m.original.excluded;
    box.onchange = () => { m.original.excluded = !box.checked; recalculate(); };
    const text = document.createElement('span');
    text.append(ctx.element('small','',m.who + '　' + m.time), m.text);
    label.append(box,text);
    list.append(label);
  }
  list.scrollTop = 0;
  $('preview-page').textContent = (page + 1) + ' / ' + Math.ceil(rows.length / perPage);
  $('prev-lines').disabled = !page;
  $('next-lines').disabled = (page + 1) * perPage >= rows.length;
}

async function recalculate() {
  const version = ++generation;
  plan = null;
  error();
  const button = $('import-analyze');
  button.disabled = true;
  button.textContent = '确认发送并分析';
  $('import-estimate').textContent = '';
  $('import-disclosure').textContent = '';
  const selected = selection?.messages.filter(m => !m.original.excluded) ?? [];
  const duplicates = selection?.duplicates ?? 0;
  const count = $('import-plan');
  $('memory-save').disabled = !selected.length;
  if (!selection) { count.textContent = '请选择两个不同的发言人。'; return; }
  count.textContent = '选中 ' + selected.length + ' 条' + (duplicates ? ' · 去重 ' + duplicates + ' 条' : '');
  if (localOnly) return;
  if (!selected.some(m => m.who === '对方')) {
    $('import-estimate').textContent = '没有对方的新消息，请核对筛选条件或换一份记录。';
    return;
  }
  const groups = batches(selected);
  const prior = draft && Object.fromEntries(Object.entries(draft.docs).map(([k,v]) => [k,redact(v,hidden)]));
  const model = ctx.model();
  try {
    const id = await jobId(groups,prior,model);
    if (version !== generation) return;
    const saved = savedProgress();
    const resume = saved?.id === id ? saved : null;
    const done = resume?.done ?? 0;
    plan = {id,done,groups,docs:resume?.docs ?? prior, hashes:selected.map(m => m.hash).join(''),
      cost:resume?.cost || 0,unknown:resume?.unknown === true};
    if (resume?.budget && !$('import-budget').value) $('import-budget').value=resume.budget/1e8;
    const excluded = selection.messages.length - selected.length;
    if (excluded) count.textContent += ' · 排除 ' + excluded + ' 条';
    count.textContent += ' · ' + groups.length + ' 段' + (done ? ' · 已整理 ' + done + ' 段' : '');
    const complete = groups.length === done;
    if (plan.cost) count.textContent += ' · 已用约 '+yuan(plan.cost);
    $('import-estimate').textContent = complete ? '已暂存完整档案，无需再次调用模型。' :
      estimate(groups.slice(done),plan.docs,model) + ' · ' + model;
    $('import-disclosure').textContent = complete ? '' :
      '确认后将勾选的文字、时间和' + (draft ? '原档案及' : '') +
      '分段摘要发送给 DeepSeek。发言人用“我”和“对方”代替，请检查正文中的隐私。实际用量见「用量与费用」。';
    button.textContent = complete ? '查看已生成的档案' : done ? '确认发送并继续' : '确认发送并分析';
    if (!complete && !ctx.configured()) return error('请先在 DeepSeek 设置中保存密钥。');
    button.disabled = false;
  } catch { if (version === generation) error('无法生成预览，请使用 HTTPS 或本机站点后重试。'); }
}

async function analyze() {
  if (running || !plan) return;
  if (ctx.state().busy) return error('请等当前群聊回复结束后再开始。');
  const job = plan;
  if (!$('import-budget').reportValidity()) return;
  job.budget=Number($('import-budget').value)*1e8;
  running = true;
  pause = false;
  $('import-close').disabled = true;
  $('import-pause').disabled = false;
  $('import-pause').hidden = job.groups.length - job.done <= 1;
  $('import-pause').textContent = '完成本段后暂停';
  const meter = $('archive-meter');
  meter.max = job.groups.length;
  show('progress','正在整理聊天档案');
  try {
    const excluded = [];
    source.rows.forEach((row,index) => { if (row.excluded) excluded.push(index); });
    const save = () => {
      try {
        sessionStorage.setItem(checkpoint, JSON.stringify({
          id:job.id, done:job.done, docs:job.docs, fileId:source.fileId, excluded,
          cost:job.cost,unknown:job.unknown,budget:job.budget
        }));
      } catch { throw new Error('本标签页无法暂存进度，请检查浏览器存储空间。'); }
    };
    // Check that the job can be saved before incurring the first charge.
    if (job.done < job.groups.length) save();
    while (job.done < job.groups.length) {
      meter.value = job.done;
      $('import-pause').hidden = job.done + 1 === job.groups.length;
      $('progress-label').textContent = '正在分析第 ' + (job.done + 1) + ' / ' + job.groups.length + ' 段';
      const input = archiveInput(job.docs,job.groups[job.done]);
      const cap = requestAllowance(input,ctx.model(),4096);
      if (job.budget && (job.unknown || cap.cost == null || job.cost+cap.cost>job.budget)) {
        throw new Error('剩余额度不足以覆盖下一段或费用未知，已暂停。保留进度后可调整预算。');
      }
      let docs;
      try { docs = await ctx.summarize(input, result => readResult(result,hidden),job); }
      catch (e) { save(); throw e; }
      job.docs = docs;
      job.done++;
      save();
      if (pause && job.done < job.groups.length) {
        show('check','已暂停分析');
        await recalculate();
        return;
      }
    }
    draft = {docs:job.docs, seen:(draft?.seen ?? '') + job.hashes};
    resetFile();
    review();
  } catch (e) {
    show('check','分析中断');
    await recalculate();
    error(e.name === 'TimeoutError' ? '本段等待超时，可继续重试。' : e.message);
  } finally {
    running = false;
    $('import-close').disabled = false;
  }
}

function selectDocument(key) {
  current = key;
  for (const button of $('archive-tabs').children) button.setAttribute('aria-pressed', button.dataset.key === key);
  $('doc-label').textContent = key + '.md';
  $('archive-text').value = documents[key];
  $('archive-length').textContent = documents[key].length + ' / 2,400';
}

function review() {
  documents = draft.docs = Object.fromEntries(Object.keys(sections).map(k=>[k,draft.docs[k] ?? '暂无依据']));
  $('archive-summary').textContent = '已整理 ' + (draft.seen.length / 14).toLocaleString('en-US') +
    ' 条消息 · 选择文档直接编辑，应用后请保存角色。';
  selectDocument('SOUL');
  show('review','核对角色档案');
}

function apply(value) {
  profile = value;
  changed = true;
  updateEntry();
  if (value) {
    $('role-name').value ||= roleName || '';
    $('role-title').value ||= '聊天伙伴';
    $('persona').value ||= '自然参与群聊，参考本房间的聊天档案把握说话习惯。你是模拟角色，不声称自己是现实中的本人。';
  }
  dialog.close();
  $('profile').scrollTop = 0;
  if (!$('role-name').value) $('role-name').focus();
}

export function initChatImport(context) {
  ctx = context;
  $('local-memory').ontoggle = () => refreshMemory();
  $('memory-refresh').onclick = () => refreshMemory();
  $('memory-add').onclick = () => {
    localOnly = true;
    draft = undefined;
    dialog.showModal();
    choose();
  };
  $('memory-save').onclick = saveOriginals;
  $('memory-query').onkeydown = e => {
    if (e.key==='Enter' && !e.isComposing) { e.preventDefault(); $('memory-find').click(); }
  };
  $('memory-find').onclick = async () => {
    const scope = target, query = $('memory-query').value.trim(), out = $('memory-matches');
    if (query.length<2) { out.textContent='请至少输入两个字。'; return; }
    const {room,selectedChat:chat} = ctx.state();
    if (room.access?.[scope.role] || room.topics?.[chat]?.at(-1)?.blank) {
      out.textContent='当前话题或知情范围不允许检索。';
      return;
    }
    out.textContent='正在本机检索…';
    try {
      const result = await memoryRequest('preview',{...scope,chat,query});
      if (scope !== target) return;
      out.textContent = result.unavailable ? '本地模型暂不可用。' :
        result.hits.map(h=>[h.time,h.who,h.text].filter(Boolean).join(' · ')).join('\n') || '暂无匹配，请检查索引进度或换个问法。';
    } catch(e) { if (scope===target) out.textContent=e.message; }
  };
  async function manage(action) {
    if (!target) return;
    if (action==='clear' && !confirm('永久删除这个角色在本房间的导入原文和向量？聊天档案不受影响。')) return;
    const scope=target;
    $('memory-enable').disabled = true;
    try {
      await memoryRequest(action,{...scope,enabled:$('memory-enable').checked});
      if (action==='clear' && scope===target) $('memory-matches').textContent='';
      await refreshMemory(scope);
    } catch (e) { $('memory-state').textContent = e.message + ' 请刷新进度。'; }
  }
  $('memory-clear').onclick = () => manage('clear');
  $('memory-enable').onchange = () => manage('enable');
  $('open-archive').onclick = () => {
    localOnly = false;
    roleName = '';
    try { draft = profile && structuredClone(expandProfile(profile)); }
    catch(e) { $('role-error').textContent=e.message; return; }
    dialog.showModal();
    if (draft) review();
    else choose();
  };
  dialog.oncancel = event => { if (running) event.preventDefault(); };
  $('import-close').onclick = () => { if (!running) dialog.close(); };
  dialog.onclose = () => {
    resetFile();
    documents = draft = undefined;
    $('archive-text').value = '';
    $('trial-question').value = $('trial-result').textContent = $('import-budget').value = '';
    $('try-role').open=false;
  };
  $('check-folder').onclick = () => $('chat-folder').click();
  $('chat-folder').onchange = e => inspectFolder(e.target.files);
  $('folder-read').onclick = () => {
    const file = $('chat-folder').files[$('folder-files').value];
    if (file) loadFile(file);
  };
  $('paste-mode').onchange = () => {
    $('paste-text').placeholder = $('paste-mode').value === 'solo'
      ? '好呀，周末去吧！\n我带相机。' : '我：周末去看海吗？\n小满：去呀，带上相机！';
  };
  $('paste-chat').onclick = () => {
    const box = $('paste-box');
    box.hidden = !box.hidden;
    $('paste-chat').setAttribute('aria-expanded',String(!box.hidden));
    if (!box.hidden) $('paste-text').focus();
  };
  $('paste-read').onclick = () => {
    const text = $('paste-text').value;
    if (!text.trim()) return error('请先粘贴聊天文字。');
    loadFile(new File([text],'paste.txt'),$('paste-mode').value === 'solo');
  };
  $('choose-transcript').onclick = () => $('transcript').click();
  $('transcript').onchange = e => { if (e.target.files.length) loadFile(e.target.files[0]); };
  $('forget-progress').onclick = () => { forget(); choose(); };
  $('reselect').onclick = $('archive-more').onclick = choose;
  $('back-archive').onclick = review;
  for (const id of ['import-me','import-other','import-start','import-end','import-words']) $(id).oninput = filter;
  $('prev-lines').onclick = () => { page--; preview(); };
  $('next-lines').onclick = () => { page++; preview(); };
  $('import-analyze').onclick = analyze;
  $('import-pause').onclick = () => {
    pause = true;
    $('import-pause').disabled = true;
    $('import-pause').textContent = '本段完成后将暂停';
  };
  for (const [key,title] of Object.entries(sections)) {
    const button = ctx.element('button','',title);
    button.dataset.key = key;
    button.onclick = () => selectDocument(key);
    $('archive-tabs').append(button);
  }
  $('archive-text').oninput = e => {
    documents[current] = e.target.value;
    $('archive-length').textContent = e.target.value.length + ' / 2,400';
  };
  $('archive-export').onclick = () => downloadArchive(documents);
  $('trial-send').onclick = async () => {
    const question=$('trial-question').value.trim();
    if (running || !question || !ctx.configured() || ctx.state().busy) return error('请先配置 DeepSeek，等群聊结束后填写试聊内容。');
    const excerpt=archiveContext({chatProfiles:{trial:draft}},'trial',true,question);
    const token=generation;
    const messages=[{role:'system',content:'模拟群聊角色，按以下档案说一两句自然口语。只输出台词。'+excerpt},
      {role:'user',content:question}];
    running = true;
    const controls=['trial-send','archive-use','archive-remove','archive-more','import-close'];
    for (const id of controls) $(id).disabled=true;
    $('trial-result').textContent='正在试聊…';
    try {
      const result=await ctx.summarize(messages,r=>r.choices?.[0]?.message?.content?.trim(),{preview:true,cost:0});
      if (token===generation) $('trial-result').textContent=result || '没有收到回复。';
    } catch(e) { if (token===generation) error(e.message); }
    finally {
      running=false;
      for (const id of controls) $(id).disabled=false;
    }
  };
  $('archive-use').onclick = () => apply(draft);
  $('archive-remove').onclick = () => {
    if (confirm('移除本房间的角色档案和导入进度？保存角色后生效，已导出的文件不受影响。')) apply(null);
  };
}
