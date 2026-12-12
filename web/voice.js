import {moods} from './library.js?v=20261212-pace';

const $ = id => document.getElementById(id);
const synth = window.speechSynthesis;
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const styles = {自然: [1, 1], 轻快: [1.1, 1.18], 温柔: [.9, 1.06], 沉稳: [.94, .85]};
const preferenceKey = 'weizuo.voiceSettings';
const controls = new WeakMap();
const recordings = new Map();
let joined = false, mic, current, ctx;
let queue = [];
let prefs = {engine: 'local', readText: false, showText: false};

export const inVoiceRoom = () => joined;

function localVoices() {
  return (synth?.getVoices() ?? []).filter(v => v.localService).sort((a, b) =>
    Number(b.lang.startsWith('zh')) - Number(a.lang.startsWith('zh')));
}

function localVoice(role) {
  const voices = localVoices();
  return voices.find(v => v.voiceURI === role?.voice) ?? voices.find(v => v.lang.startsWith('zh'));
}

function support() {
  const cloud = $('voice-engine').value === 'deepseek';
  const count = localVoices().length;
  $('voice-support').textContent = [
    cloud ? '可选海星或暗潮。播放和试听会将台词发送给 DeepSeek，使用当前密钥，按量另计费。进入语音房间后会自动调用。'
      : count ? '检测到 ' + count + ' 个本机音色，朗读不产生 API 费用。' : '未发现本机音色，可安装系统中文语音或直接查看原文。',
    !Recognition && '浏览器不支持听写，仍可打字。'
  ].filter(Boolean).join(' ');
  $('join-voice').disabled = !Recognition && !count && !cloud;
  $('dictate').disabled = !Recognition;
}

function refreshVoices(saved) {
  const voices = localVoices();
  const select = $('voice-name');
  select.replaceChildren(new Option('本机中文音色', ''), ...voices.map(v => new Option(v.name, v.voiceURI)));
  if (saved && !voices.some(v => v.voiceURI === saved)) select.append(new Option('此设备缺少原音色', saved));
  select.value = saved || '';
  support();
}

export function editSound(role) {
  refreshVoices(role?.voice);
  const cloud = prefs.engine === 'deepseek';
  $('local-voice-label').hidden = cloud;
  $('cloud-voice-label').hidden = !cloud;
  $('cloud-voice').value = role?.cloudVoice ?? 'stella';
  $('voice-mode').value = role?.voiceMode ?? 'auto';
  $('voice-rate').value = String(role?.voiceRate ?? 1);
  $('voice-mood').replaceChildren(...['自动', ...moods].map(m => new Option(m, m)));
  $('voice-mood').value = role?.mood || '自动';
  $('sound-note').textContent = cloud ? 'DeepSeek 试听与播放会按量计费。语气通过播放速度调整。' :
    '使用设备音色。可在聊天框下方的「语音」里切换合成方式。';
  $('preview-status').textContent = '';
}

export function soundValues() {
  return {voice: $('voice-name').value, mood: $('voice-mood').value, voiceMode: $('voice-mode').value,
    cloudVoice: $('cloud-voice').value, voiceRate: Number($('voice-rate').value)};
}

function release(item) {
  if (item.audio) {
    item.audio.onended = item.audio.onerror = null;
    item.audio.pause();
    URL.revokeObjectURL(item.url);
  }
  item.control?.playing(false);
}

export function quiet() {
  queue = [];
  const item = current;
  current = null;
  if (item) {
    item.controller?.abort();
    if (item.speech) synth.cancel();
    release(item);
  }
  const handle = mic;
  mic = null;
  handle?.abort();
  $('dictate').classList.remove('listening');
  $('voice-state').textContent = '语音房间';
}

export function leaveVoice() {
  quiet();
  recordings.clear();
  joined = false;
  $('voice-bar').hidden = true;
  $('voice').setAttribute('aria-pressed', 'false');
}

// Keep only a few recent WAVs in memory. Never persist audio or upload local voices.
async function playCloud(item, rate, finish) {
  const {role, message, text} = item;
  const voice = role.cloudVoice === 'tide' ? 'tide' : 'stella';
  const cached = recordings.get(message);
  item.controller = new AbortController();
  const blob = cached?.voice === voice ? cached.blob : await ctx.synthesize(text, voice, item.controller.signal, message);
  if (current !== item) return;
  if (message && blob.size < 5000000) {
    recordings.set(message, {voice, blob});
    if (recordings.size > 6) recordings.delete(recordings.keys().next().value);
  }
  const audio = item.audio = new Audio();
  item.url = URL.createObjectURL(blob);
  audio.onended = () => finish();
  audio.onerror = () => finish('语音无法播放，请查看原文。');
  audio.src = item.url;
  audio.playbackRate = rate;
  await audio.play();
}

function playNext() {
  if (current || !queue.length || mic) return;
  const item = current = queue.shift();
  const {role, text, mood, preview, control} = item;
  const status = $(preview ? 'preview-status' : 'voice-state');
  const style = role.mood && role.mood !== '自动' ? role.mood : mood;
  const [pace, pitch] = styles[moods.includes(style) ? style : '自然'];
  const rate = pace * (role.voiceRate ?? 1);
  const finish = error => {
    if (current !== item) return;
    current = null;
    release(item);
    if (error) control?.fail(error);
    status.textContent = error || (preview ? '试听结束' : '语音房间');
    playNext();
  };
  control?.playing(true);
  status.textContent = preview ? '正在试听…' : role.name + ' 正在说话';
  if (prefs.engine === 'deepseek') {
    playCloud(item, rate, finish).catch(error => {
      if (current !== item) return;
      finish(error.name === 'TimeoutError' ? '语音合成超时，请重试。' :
        error.name === 'NotAllowedError' ? '浏览器已暂停自动播放，请点语音条收听。' : error.message || '语音合成失败。');
    });
    return;
  }
  try {
    const voice = localVoice(role);
    if (!voice) return finish('没有可用的本机音色，请在语音设置中更换。');
    const speech = item.speech = new SpeechSynthesisUtterance(text.replace(/[*#\x60]/g, ''));
    speech.voice = voice;
    speech.lang = voice.lang;
    speech.rate = rate;
    speech.pitch = pitch;
    speech.onend = () => finish();
    speech.onerror = () => finish('未能播放，请更换本机音色。');
    synth.speak(speech);
  } catch { finish('未能播放，请更换本机音色。'); }
}

export function voiceBubble(message) {
  const {element, graphic} = ctx;
  const node = element('div', 'bubble voice-message');
  const row = element('div', 'voice-row');
  const play = element('button', 'voice-play');
  const wave = element('span', 'voice-wave');
  wave.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 14; i++) wave.append(element('i'));
  const toggle = element('button', 'voice-toggle');
  const words = element('div', 'voice-words', message.text);
  const hint = element('small', 'voice-hint');
  hint.setAttribute('role', 'status');
  row.append(play, toggle);
  node.append(row, words, hint);
  const sender = () => ctx.findRole(message.roleId) ?? {name: message.name};
  function show(open) {
    words.hidden = !open;
    toggle.textContent = open ? '收起' : '原文';
    toggle.setAttribute('aria-expanded', String(open));
  }
  const control = {
    refresh: () => show(prefs.showText || (prefs.engine === 'local' && !localVoice(sender()))),
    playing(active) {
      const label = active ? '停止' : '播放';
      play.setAttribute('aria-label', label + message.name + '的语音');
      play.setAttribute('aria-pressed', String(active));
      play.replaceChildren(graphic(active ? 'stop' : 'sound'), wave, label);
      if (active) hint.textContent = '';
    },
    fail(error) {
      const follow = ctx.atBottom();
      show(true);
      hint.textContent = error;
      if (follow) ctx.scrollDown();
    }
  };
  toggle.onclick = () => {
    const follow = ctx.atBottom();
    show(words.hidden);
    if (follow) ctx.scrollDown();
  };
  play.onclick = () => {
    const stop = current?.control === control;
    quiet();
    if (stop) return;
    queue.push({message, role: sender(), text: message.text, mood: message.mood, control});
    playNext();
  };
  controls.set(message, control);
  control.playing(false);
  control.refresh();
  return node;
}

export function narrate(role, message, mood) {
  if (!joined || (message.delivery !== 'voice' && !prefs.readText)) return;
  queue.push({role, message, text: message.text, mood, control: controls.get(message)});
  playNext();
}

function dictate() {
  if (!joined || !Recognition) return;
  if (mic) return mic.stop();
  quiet();
  ctx.interrupt();
  const handle = new Recognition();
  mic = handle;
  handle.lang = 'zh-CN';
  handle.continuous = false;
  let outcome = '未听清，请重试。';
  handle.onresult = event => {
    if (mic !== handle) return;
    const words = event.results[0][0].transcript;
    const draft = ctx.draft;
    if (draft.value.length + words.length > draft.maxLength) {
      outcome = '输入框空间不足，请先发送草稿。';
      return;
    }
    draft.value += words;
    draft.dispatchEvent(new Event('input'));
    outcome = '已填入草稿，请确认后发送。';
  };
  handle.onerror = event => {
    outcome = event.error === 'not-allowed' ? '麦克风未获授权，仍可打字。' : '语音识别不可用，仍可打字。';
  };
  handle.onend = () => {
    if (mic !== handle) return;
    mic = null;
    $('dictate').classList.remove('listening');
    $('voice-state').textContent = outcome;
    playNext();
  };
  $('voice-state').textContent = '正在听，点说话结束';
  $('dictate').classList.add('listening');
  try { handle.start(); } catch { handle.onend(); }
}

function savePreferences() {
  const next = {engine: $('voice-engine').value, readText: $('read-text').checked, showText: $('show-transcripts').checked};
  try {
    localStorage.setItem(preferenceKey, JSON.stringify(next));
  } catch {
    $('voice-error').textContent = '无法保存语音设置，请检查浏览器存储权限。';
    return false;
  }
  if (prefs.engine !== next.engine || prefs.readText !== next.readText) quiet();
  const follow = ctx.atBottom();
  prefs = next;
  for (const message of ctx.messages()) controls.get(message)?.refresh();
  if (follow) ctx.scrollDown();
  $('voice-dialog').close();
  return true;
}

export function initVoice(services) {
  ctx = services;
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));
    if (saved) prefs = {engine: saved.engine === 'deepseek' ? 'deepseek' : 'local',
      showText: saved.showText === true, readText: saved.readText === true};
  } catch { /* Default to local playback. */ }
  if (synth) synth.onvoiceschanged = () => refreshVoices($('voice-name').value);
  $('voice').onclick = () => {
    $('voice-engine').value = prefs.engine;
    $('read-text').checked = prefs.readText;
    $('show-transcripts').checked = prefs.showText;
    $('join-voice').hidden = joined;
    $('voice-error').textContent = '';
    support();
    $('voice-dialog').showModal();
  };
  $('voice-engine').onchange = support;
  $('save-voice').onclick = savePreferences;
  $('join-voice').onclick = () => {
    if (!savePreferences()) return;
    joined = true;
    $('voice-bar').hidden = false;
    $('voice').setAttribute('aria-pressed', 'true');
  };
  $('dictate').onclick = dictate;
  $('hush').onclick = () => { quiet(); ctx.interrupt(); };
  $('hangup').onclick = leaveVoice;
  $('try-voice').onclick = () => {
    quiet();
    queue.push({role: soundValues(), text: '你好，我是' + ($('role-name').value || '新成员') + '。今天想聊点什么？', preview: true});
    playNext();
  };
  $('stop-preview').onclick = () => { quiet(); $('preview-status').textContent = '已停止试听'; };
  $('profile').addEventListener('close', () => { if (current?.preview) quiet(); });
  window.addEventListener('pagehide', leaveVoice);
}
