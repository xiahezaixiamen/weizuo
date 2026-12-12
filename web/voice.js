import {moods} from './library.js';

const $ = id => document.getElementById(id);
const synth = window.speechSynthesis;
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const styles = {自然: [1, 1], 轻快: [1.1, 1.18], 温柔: [.9, 1.06], 沉稳: [.94, .85]};
let joined = false, mic, generation = 0, current, previewing = false, ctx;
let queue = [];

function localVoices() {
  return (synth?.getVoices() ?? []).filter(v => v.localService).sort((a, b) =>
    Number(b.lang.startsWith('zh')) - Number(a.lang.startsWith('zh')));
}

function refreshVoices(saved) {
  const voices = localVoices();
  const select = $('voice-name');
  select.replaceChildren(new Option('本机中文音色', ''), ...voices.map(v => new Option(v.name, v.voiceURI)));
  if (saved && !voices.some(v => v.voiceURI === saved)) select.append(new Option('此设备缺少原音色', saved));
  select.value = saved || '';
  $('voice-support').textContent = [
    voices.length ? '本机可用音色 ' + voices.length + ' 个。' : '未发现本地音色，可安装系统中文语音后重试。',
    !Recognition && '浏览器不支持听写，仍可打字。'
  ].filter(Boolean).join(' ');
  $('join-voice').disabled = !Recognition && !voices.length;
  $('dictate').disabled = !Recognition;
}

export function editSound(role) {
  refreshVoices(role?.voice);
  $('voice-mood').replaceChildren(...['自动', ...moods].map(m => new Option(m, m)));
  $('voice-mood').value = role?.mood || '自动';
  $('preview-status').textContent = '';
}

export function soundValues() {
  return {voice: $('voice-name').value, mood: $('voice-mood').value};
}

export function quiet() {
  generation++;
  queue = [];
  if (current) synth?.cancel();
  current = null;
  previewing = false;
  const handle = mic;
  mic = null;
  handle?.abort();
  $('dictate').classList.remove('listening');
  $('voice-state').textContent = '语音房间';
}

export function leaveVoice() {
  quiet();
  joined = false;
  $('voice-bar').hidden = true;
  $('voice').setAttribute('aria-pressed', 'false');
}

function playNext() {
  if (current || !queue.length || mic) return;
  const {role, text, mood, preview} = queue.shift();
  const status = $(preview ? 'preview-status' : 'voice-state');
  const voices = localVoices();
  const voice = voices.find(v => v.voiceURI === role.voice) ?? voices.find(v => v.lang.startsWith('zh'));
  if (!voice) {
    status.textContent = '没有可用中文音色，请在角色设置中选择本机音色。';
    return playNext();
  }
  const style = role.mood && role.mood !== '自动' ? role.mood : mood;
  const [rate, pitch] = styles[moods.includes(style) ? style : '自然'];
  const token = generation;
  const speech = new SpeechSynthesisUtterance(text.replace(/[*#\x60]/g, ''));
  speech.voice = voice;
  speech.lang = voice.lang;
  speech.rate = rate;
  speech.pitch = pitch;
  current = speech;
  previewing = Boolean(preview);
  const finish = ok => {
    if (generation !== token || current !== speech) return;
    current = null;
    previewing = false;
    status.textContent = ok ? (preview ? '试听结束' : '语音房间') : '未能播放，请更换本地音色。';
    playNext();
  };
  speech.onend = () => finish(true);
  speech.onerror = () => finish(false);
  status.textContent = preview ? '正在试听…' : role.name + ' 正在说话';
  try { synth.speak(speech); } catch { finish(false); }
}

export function narrate(role, text, mood) {
  if (!joined) return;
  queue.push({role, text, mood});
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

export function initVoice(controls) {
  ctx = controls;
  if (synth) synth.onvoiceschanged = () => refreshVoices($('voice-name').value);
  $('voice').onclick = () => {
    if (joined) return leaveVoice();
    refreshVoices($('voice-name').value);
    $('voice-dialog').showModal();
  };
  $('join-voice').onclick = () => {
    joined = true;
    $('voice-dialog').close();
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
  $('profile').addEventListener('close', () => { if (previewing) quiet(); });
  window.addEventListener('pagehide', leaveVoice);
}
