const $ = id => document.getElementById(id);
const dialog = $('crop-dialog');
const preview = $('crop-preview');
const zoom = $('crop-zoom');
const file = $('portrait-file');
const error = $('portrait-error');
const options = $('portrait-options');
const save = $('role-form').querySelector('[type=submit]');

let draft, render, bitmap, drag, centerX, centerY;
let selection = 0;

// Keep changes in the form until the whole role is saved.
export function editPortrait(ctx, role) {
  selection++;
  save.disabled = false;
  draft = {tone: role?.tone ?? ctx.tones[ctx.state().roles.length % ctx.tones.length], photo: role?.photo};
  render = () => {
    $('profile-avatar').replaceChildren(ctx.avatar(draft));
    $('remove-portrait').hidden = !draft.photo;
    $('pick-portrait').querySelector('span').textContent = draft.photo ? '更换图片' : '上传头像';
    for (const option of options.children) {
      option.setAttribute('aria-pressed', String(!draft.photo && option.value === draft.tone));
    }
    error.textContent = '';
  };
  options.replaceChildren(...ctx.tones.map((tone, i) => {
    const option = ctx.element('button');
    option.type = 'button';
    option.value = tone;
    option.setAttribute('aria-label', '内置头像 ' + (i + 1));
    option.append(ctx.avatar({tone}));
    option.onclick = () => {
      draft = {tone};
      render();
    };
    return option;
  }));
  render();
}

export function portraitValues() {
  return draft;
}

$('remove-portrait').onclick = () => {
  delete draft.photo;
  render();
  $('pick-portrait').focus();
};
$('profile-avatar').onclick = $('pick-portrait').onclick = () => file.click();

function side() {
  return Math.min(bitmap.width, bitmap.height) * 100 / zoom.valueAsNumber;
}

function draw() {
  const size = side();
  const half = size / 2;
  centerX = Math.max(half, Math.min(bitmap.width - half, centerX));
  centerY = Math.max(half, Math.min(bitmap.height - half, centerY));
  const g = preview.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, preview.width, preview.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, centerX - half, centerY - half, size, size, 0, 0, preview.width, preview.height);
}

function reset() {
  zoom.value = '100';
  centerX = bitmap.width / 2;
  centerY = bitmap.height / 2;
  draw();
}

file.onchange = async () => {
  const source = file.files[0];
  file.value = '';
  if (!source) return;
  const id = ++selection;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(source.type) || source.size > 10 * 1024 * 1024) {
    save.disabled = false;
    error.textContent = '请选择 10 MB 以内的 JPG、PNG 或 WebP 图片。';
    return;
  }
  error.textContent = '';
  save.disabled = true;
  try {
    const image = await createImageBitmap(source);
    if (id !== selection || !$('profile').open) {
      image.close();
      return;
    }
    bitmap = image;
    reset();
    dialog.showModal();
    preview.focus();
  } catch {
    if (id === selection) error.textContent = '无法读取图片，请换一张再试。';
  } finally {
    if (id === selection) save.disabled = false;
  }
};

$('profile').addEventListener('close', () => {
  selection++;
  save.disabled = false;
});
dialog.addEventListener('close', () => {
  bitmap?.close();
  bitmap = drag = null;
  preview.getContext('2d').clearRect(0, 0, preview.width, preview.height);
});
zoom.oninput = draw;
$('crop-reset').onclick = reset;
$('crop-apply').onclick = () => {
  // Only the square thumbnail survives, without the source file or its metadata.
  draft.photo = preview.toDataURL('image/jpeg', 0.86);
  if (draft.photo.length > 80000) draft.photo = preview.toDataURL('image/jpeg', 0.65);
  render();
  dialog.close();
};

preview.onpointerdown = event => {
  if (!event.isPrimary || event.button !== 0) return;
  preview.setPointerCapture(event.pointerId);
  drag = {id:event.pointerId, x:event.clientX, y:event.clientY, cx:centerX, cy:centerY};
};
preview.onpointermove = event => {
  if (event.pointerId !== drag?.id) return;
  const scale = side() / preview.clientWidth;
  centerX = drag.cx - (event.clientX - drag.x) * scale;
  centerY = drag.cy - (event.clientY - drag.y) * scale;
  draw();
};
preview.onlostpointercapture = () => { drag = null; };
preview.onkeydown = event => {
  const step = side() / 50;
  switch (event.key) {
    case 'ArrowLeft': centerX += step; break;
    case 'ArrowRight': centerX -= step; break;
    case 'ArrowUp': centerY += step; break;
    case 'ArrowDown': centerY -= step; break;
    default: return;
  }
  event.preventDefault();
  draw();
};
