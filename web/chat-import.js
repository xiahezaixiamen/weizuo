import {readTranscript, selectRows, batches, redact} from './transcript.js';
import {sections, archiveInput, readResult, estimate, jobId, downloadArchive, archiveContext} from './role-archive.js?v=20261212-pace';
import {requestAllowance, yuan} from './billing.js?v=20261212-pace';
import {expandProfile} from './storage.js';

const $ = id => document.getElementById(id);
const dialog = $('chat-import');
const perPage = 12;
let ctx, source, profile, draft, documents, current, checkpoint, roleName, plan, generation = 0;
let running = false, pause = false, changed = false, page = 0, selection, hidden;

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

function updateEntry() {
  $('open-archive').querySelector('span').textContent = changed ?
    (profile ? '档案已应用 · 请保存角色' : '档案待移除 · 请保存角色') :
    profile ? '查看或追加聊天档案 · 12 份 MD' : '从聊天记录生成档案 · 微信 / QQ';
}

export function prepareArchive(room, role) {
  profile = room.chatProfiles?.[role?.id];
  changed = false;
  checkpoint = 'weizuo.archive.' + room.id + '.' + (role?.id ?? 'new');
  updateEntry();
}

export function applyArchive(room, id) {
  if (!changed) return;
  if (profile) (room.chatProfiles ??= {})[id] = profile;
  else if (room.chatProfiles) delete room.chatProfiles[id];
}

export function archiveSaved(replaced) {
  if (!changed) return;
  forget();
  if (replaced) ctx.clearSnapshots().then(ctx.scheduleBackup);
}

function resetFile() {
  generation++;
  $('transcript').value = '';
  $('import-words').value = $('import-start').value = $('import-end').value = '';
  $('import-filter').open = false;
  $('import-me').replaceChildren();
  $('import-other').replaceChildren();
  $('import-preview').replaceChildren();
  $('choose-transcript').disabled = false;
  source = selection = plan = hidden = undefined;
}

function choose() {
  resetFile();
  $('back-archive').hidden = !draft;
  const saved = savedProgress();
  $('import-recovery').hidden = !saved;
  if (saved) $('import-recovery').querySelector('p').textContent =
    '本标签页已暂存 ' + saved.done + ' 段摘要。选回原文件并使用相同筛选可接续，开始另一份分析会替换进度。';
  show('pick', draft ? '追加同一个人的记录' : '从聊天记录生成档案');
}

async function loadFile(file) {
  const task = ++generation;
  error();
  $('choose-transcript').disabled = true;
  try {
    const parsed = await readTranscript(file);
    if (task !== generation) return;
    source = parsed;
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
    $('import-count').textContent = people.length + ' 位发言人 · ' + source.rows.length + ' 条文字' +
      (source.skipped ? ' · 跳过 ' + source.skipped + ' 条无效或非文字消息' : '');
    show('check',draft ? '核对新增记录' : '你想创建哪个角色？');
    $('import-other').parentElement.firstChild.textContent=draft ? '要更新的角色' : '要创建的角色';
    filter();
  } catch (e) {
    if (task === generation) error(e.message);
  } finally {
    if (task === generation) $('choose-transcript').disabled = false;
  }
}

function filter() {
  const me = $('import-me').value, other = $('import-other').value;
  hidden = $('import-words').value.split(/[，,、\n]/).map(v => v.trim()).filter(Boolean);
  roleName = other.replace(/\s*[（(<][^()（）<>]+[）)>]$/,'').replace(/[\s@＠]/g,'').slice(0,12);
  if (/^(?:我|对方|全体|\d+|wxid_.*)$/i.test(roleName)) roleName = '';
  page = 0;
  selection = me && other && me !== other ? selectRows(source.rows,me,other,draft?.seen,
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
  if (!selection) { count.textContent = '请选择两个不同的发言人。'; return; }
  count.textContent = '选中 ' + selected.length + ' 条' + (duplicates ? ' · 去重 ' + duplicates + ' 条' : '');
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
  $('open-archive').onclick = () => {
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
