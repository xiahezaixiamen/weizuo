const $ = (id) => document.getElementById(id);
const dialog = $('personal-dialog');
const button = $('open-personal');
const fields = $('personal-fields');
const list = $('personal-files');
const notes = $('personal-notes');
const notice = $('personal-notice');
const save = $('personal-apply');
const limit = 24000;
const limitMessage = '个人信息最多 24,000 字符。请移除较大的文件或缩短手写内容。';
const contexts = new Map();
let draftFiles = new Map();
let currentChat;
let saving;

export function setPersonalChat(id) {
  currentChat = id;
  button.disabled = !id;
  button.toggleAttribute('data-attached', contexts.has(id));
  button.title = contexts.has(id) ? '本会话已启用个人信息' : '本会话未启用个人信息';
}

export function personalContext() {
  return contexts.get(currentChat)?.context ?? '';
}

export function forgetPersonalChat(id) {
  contexts.delete(id);
}

function renderFiles() {
  const rows = document.createDocumentFragment();
  for (const path of draftFiles.keys()) {
    const row = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = path;
    name.title = path;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '移除';
    remove.setAttribute('aria-label', '移除 ' + path);
    remove.onclick = () => {
      draftFiles.delete(path);
      notice.textContent = '';
      renderFiles();
      (list.querySelector('button') ?? $('pick-personal-files')).focus();
    };
    row.append(name, remove);
    rows.append(row);
  }
  list.replaceChildren(rows);
  list.hidden = !draftFiles.size;
}

function addFiles(input) {
  let unsupported = 0;
  for (const file of input.files) {
    if (!/\.(md|markdown|txt)$/i.test(file.name)) {
      unsupported++;
      continue;
    }
    draftFiles.set(file.webkitRelativePath || file.name, {file});
  }
  input.value = '';
  notice.textContent = unsupported ? unsupported + ' 个文件格式不受支持。可添加 Markdown 和 TXT。' : '';
  renderFiles();
}

for (const [picker, control] of [['pick-personal-files', 'personal-pick'], ['pick-personal-folder', 'personal-folder']]) {
  const input = $(control);
  $(picker).onclick = () => input.click();
  input.onchange = () => addFiles(input);
}

button.onclick = () => {
  if (!currentChat) return;
  saving = undefined;
  fields.disabled = save.disabled = false;
  const applied = contexts.get(currentChat);
  draftFiles = new Map(applied?.files);
  notes.value = applied?.notes ?? '';
  notice.textContent = '';
  renderFiles();
  dialog.showModal();
};

$('personal-form').onsubmit = async (event) => {
  event.preventDefault();
  if (saving) return;
  const operation = {};
  const id = currentChat;
  const text = notes.value.trim();
  const parts = text ? [text] : [];
  let length = text.length;

  saving = operation;
  fields.disabled = save.disabled = true;
  notice.textContent = '';

  try {
    for (const [path, attachment] of draftFiles) {
      const overhead = path.length + 1 + (parts.length ? 2 : 0);
      const remaining = limit - length - overhead;
      if (remaining < 0 || attachment.file.size > remaining * 4 + 3) throw new Error(limitMessage);
      if (attachment.text === undefined) {
        try {
          attachment.text = (await attachment.file.text()).trim();
        } catch {
          throw new Error('无法读取「' + path + '」，请重新选择这个文件。');
        }
      }
      if (saving !== operation || !dialog.open || id !== currentChat) return;
      if (!attachment.text) continue;
      if (attachment.text.length > remaining) throw new Error(limitMessage);
      parts.push(path + '\n' + attachment.text);
      length += overhead + attachment.text.length;
    }
    const context = parts.join('\n\n');
    if (context) contexts.set(id, {context, files: draftFiles, notes: text});
    else forgetPersonalChat(id);
    setPersonalChat(id);
    dialog.close();
  } catch (error) {
    if (saving === operation) notice.textContent = error.message;
  } finally {
    if (saving === operation) {
      saving = undefined;
      fields.disabled = save.disabled = false;
    }
  }
};

dialog.addEventListener('close', () => {
  if (dialog.open) return;
  saving = undefined;
  draftFiles = new Map();
  list.replaceChildren();
  notes.value = '';
});
