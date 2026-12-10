const $ = (id) => document.getElementById(id);
const dialog = $('personal-dialog');
const button = $('open-personal');
const folder = $('personal-folder');
const search = $('personal-search');
const showSensitive = $('personal-sensitive');
const list = $('personal-files');
const preview = $('personal-preview');
const add = $('personal-add');
const notice = $('personal-notice');
const limit = 24000;
const displayLimit = 100;
const contexts = new Map();
let files = [];
let currentChat;
let reading;

export function setPersonalChat(id) {
  currentChat = id;
  button.disabled = !id;
  button.toggleAttribute('data-attached', contexts.has(id));
  button.title = contexts.has(id) ? '本会话已启用个人信息' : '本会话未启用个人信息';
}

export function personalContext() {
  return contexts.get(currentChat) ?? '';
}

export function forgetPersonalChat(id) {
  contexts.delete(id);
}

function replaceFileList() {
  const query = search.value.trim().toLowerCase();
  const matches = files.filter(({path, sensitive}) =>
    (!sensitive || showSensitive.checked) && path.toLowerCase().includes(query));
  list.replaceChildren(...matches.slice(0, displayLimit).map(({path, index, sensitive}) =>
    new Option((sensitive ? '敏感 · ' : '') + path, index)));
  list.disabled = !matches.length;
  add.disabled = !matches.length || Boolean(reading);
  if (!matches.length) {
    notice.textContent = files.length ? '没有匹配的文件。' : '选择 WhoAmI 根目录后，可从 data 文件夹里挑选 Markdown 或文本。';
  } else if (matches.length > displayLimit) {
    notice.textContent = '找到 ' + matches.length + ' 份资料，先显示 ' + displayLimit + ' 份。输入文件名可缩小范围。';
  } else {
    notice.textContent = '';
  }
}

function isSensitive(path) {
  return /^data\/(?:20-health\/|30-life\/(?:identity|finance)\/)/i.test(path);
}

folder.onchange = () => {
  files = Array.from(folder.files, (file, index) => {
    const path = file.webkitRelativePath.split('/').slice(1).join('/');
    return {file, index, path, sensitive: isSensitive(path)};
  }).filter(({path}) =>
    /^data\/.+\.(md|txt)$/i.test(path) &&
    !path.split('/').some((part) => part.startsWith('.')) &&
    !/^data\/(?:00-inbox\/demo\/|60-wiki\/self\/demo-profile\.md$)/i.test(path)
  );
  // Put the compiled self-profile ahead of raw records in the chooser.
  files.sort((a, b) => Number(b.path.startsWith('data/60-wiki/self/')) - Number(a.path.startsWith('data/60-wiki/self/'))
    || a.path.localeCompare(b.path, 'zh-CN'));
  search.value = '';
  replaceFileList();
};

search.oninput = showSensitive.onchange = replaceFileList;

button.onclick = () => {
  if (!currentChat) return;
  reading = undefined;
  $('personal-apply').disabled = false;
  preview.value = personalContext();
  showSensitive.checked = false;
  $('personal-clear').disabled = !preview.value;
  replaceFileList();
  dialog.showModal();
};

add.onclick = async () => {
  const entry = files.find(({index}) => index === Number(list.value));
  if (!entry || reading) return;
  const task = {};
  reading = task;
  add.disabled = true;
  $('personal-apply').disabled = true;
  try {
    const text = (await entry.file.slice(0, limit * 4).text()).trim();
    if (reading !== task) return;
    const current = preview.value.trim();
    const prefix = (current ? current + '\n\n' : '') + entry.path + '\n';
    const available = limit - prefix.length;
    if (!text || available <= 0) {
      notice.textContent = text ? '预览已满，请先删减内容。' : '该文件没有可加入的文本。';
      return;
    }
    preview.value = prefix + text.slice(0, available);
    notice.textContent = text.length > available || entry.file.size > limit * 4
      ? '文件超过预览剩余空间，只加入了开头。请检查并编辑预览后再启用。'
      : '已加入预览，可编辑后再启用。';
  } catch {
    if (reading === task) notice.textContent = '无法读取这份资料，可以重新选择文件夹。';
  } finally {
    if (reading === task) {
      reading = undefined;
      add.disabled = list.disabled;
      $('personal-apply').disabled = false;
    }
  }
};

$('personal-form').onsubmit = (event) => {
  event.preventDefault();
  if (reading) return;
  const text = preview.value.trim();
  if (!text) {
    notice.textContent = '请先选择资料或在预览里填写想共享的内容。';
    return;
  }
  contexts.set(currentChat, text.slice(0, limit));
  setPersonalChat(currentChat);
  dialog.close();
};

$('personal-clear').onclick = () => {
  forgetPersonalChat(currentChat);
  setPersonalChat(currentChat);
  dialog.close();
};

dialog.addEventListener('close', () => {
  // A late disk read must never replace the preview of a reopened dialog.
  if (dialog.open) return;
  reading = undefined;
  $('personal-apply').disabled = false;
  preview.value = '';
});
