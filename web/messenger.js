import {store as localStorage} from './database.js';
import {historyKey} from './library.js?v=20261214-circle';

const $ = id => document.getElementById(id);
const matches = (text, query) => text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

function lastMessage(id) {
  // Read just the local tail. Do not expand archived pages or index private chats.
  try {
    const value = JSON.parse(localStorage.getItem(historyKey(id)) || '[]');
    return (value.tail ?? value).at(-1);
  } catch { return null; }
}

export function initMessenger(ctx) {
  const {element, avatar, graphic, state} = ctx;
  function attachPicker(trigger, draft) {
    const picker = $(trigger.id + '-list');
    function showEmoji(open) {
      picker.hidden = !open;
      trigger.setAttribute('aria-expanded',String(open));
      if (open) {
        if (draft.id === 'draft') ctx.hideMentions();
        picker.firstElementChild.focus();
      }
    }
    for (const face of '😊 😄 😂 🤣 🥹 😍 🤔 😮 😭 😅 🙃 😎 🥳 🤗 😴 👀 👍 👏 🙌 🤝 🙏 ✨ ❤️ 🔥 🎉 💡 ☕ 🍀 🎨 🐱'.split(' ')) {
      const pick = element('button','',face);
      pick.type = 'button';
      pick.onclick = () => {
        const {selectionStart:start,selectionEnd:end} = draft;
        if (draft.value.length - (end-start) + face.length <= draft.maxLength) {
          draft.setRangeText(face,start,end,'end');
          draft.dispatchEvent(new Event('input',{bubbles:true}));
        }
        showEmoji(false);
        draft.focus();
      };
      picker.append(pick);
    }
    trigger.onclick = () => showEmoji(picker.hidden);
    document.addEventListener('pointerdown',e=>{
      if (!picker.hidden && !picker.contains(e.target) && !trigger.contains(e.target)) showEmoji(false);
    });
    document.addEventListener('keydown',e=>{
      if (!picker.hidden && e.key === 'Escape') {
        e.preventDefault();
        showEmoji(false);
        draft.focus();
      }
    },true);
    document.addEventListener('focusin',e=>{
      if (!picker.hidden && !picker.contains(e.target) && !trigger.contains(e.target)) showEmoji(false);
    });
    draft.closest('dialog')?.addEventListener('close',()=>showEmoji(false));
  }
  attachPicker($('emoji'), $('draft'));
  attachPicker($('aside-emoji'), $('aside-text'));
  const filter = $('list-filter'), directory = $('directory'), inspector = $('inspector');
  let contactId;
  function filterRows() {
    const chats = [...$('conversations').children], members = [...$('members').children];
    for (const row of [...chats, ...members]) row.hidden = !matches(row.textContent, filter.value);
    $('no-results').hidden = !filter.value.trim() || members.some(r=>!r.hidden) ||
      (directory.hidden && chats.some(r=>!r.hidden));
  }
  filter.oninput = filterRows;
  filter.onkeydown = e => {
    if (e.key === 'Escape' && filter.value) {
      e.preventDefault();
      e.stopPropagation();
      filter.value = '';
      filterRows();
    }
    if (e.key === 'Enter' && !e.isComposing) {
      const chat = directory.hidden && $('conversations').querySelector('.conversation:not([hidden]) .conversation-name');
      (chat || $('members').querySelector('.member:not([hidden])'))?.click();
    }
  };

  function mosaic() {
    const group = element('span','mosaic');
    group.setAttribute('aria-hidden','true');
    group.append(...state().roles.slice(0,4).map(avatar));
    return group;
  }
  function preview(row, message) {
    const when = row.querySelector('time'), brief = row.querySelector('.snippet');
    brief.textContent = message ? message.name + '：' + String(message.text).slice(0,120) : '开始聊天';
    const date = new Date(message?.time);
    when.textContent = !Number.isFinite(+date) ? '' : date.toDateString() === new Date().toDateString()
      ? date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})
      : date.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'});
  }
  function decorate(row, chat) {
    const name = row.querySelector('.conversation-name');
    const summary = element('div','chat-summary');
    const heading = element('div','chat-line');
    heading.append(name,element('time'));
    summary.append(heading,element('span','snippet'));
    row.prepend(mosaic(),summary);
    preview(row,lastMessage(chat.id));
  }
  function updatePreview(message) {
    const row = $('conversations').querySelector('[aria-current]')?.closest('.conversation');
    if (row) preview(row,message);
    if (filter.value) filterRows();
  }
  function action(label, symbol, handler) {
    const node = element('button');
    node.append(graphic(symbol),element('span','',label));
    node.onclick = handler;
    return node;
  }
  function profile() {
    if (directory.hidden) return;
    const {roles,room} = state();
    const role = roles.find(r=>r.id===contactId) ?? roles[0];
    if (!role) return directory.replaceChildren(element('p','','房间还没有成员'));
    contactId = role.id;
    for (const [i,row] of [...$('members').children].entries())
      row.setAttribute('aria-current',String(roles[i]?.id===contactId));
    const card = element('div','contact-card');
    const head = element('div','contact-intro');
    const name = element('div');
    name.append(element('h2','',role.name),element('small','',role.title));
    head.append(avatar(role),name);
    const info = element('dl');
    const model = [...$('model').options].find(o=>o.value===ctx.modelFor(role));
    for (const [label,value] of [['所在房间',room.name],['使用模型',model?.text || 'DeepSeek'],
      ['共同会话',state().conversations.filter(c=>c.roomId===room.id).length]]) {
      info.append(element('dt','',label),element('dd','',value));
    }
    const actions = element('div','contact-actions');
    actions.append(action('发消息','chat',()=>ctx.private(role.id,false)),
      action('悄悄话','lock',()=>ctx.private(role.id,true)),
      action('编辑角色','edit',()=>ctx.openRole(role)));
    card.append(head,info,actions);
    directory.replaceChildren(card);
    syncControls();
  }
  function syncControls() {
    const {room,partial} = state();
    $('show-people').disabled = $('room-info').disabled = !room;
    $('emoji').disabled = partial;
    $('attach').disabled = $('open-personal').disabled;
    const actions = directory.querySelectorAll('.contact-actions button');
    for (const button of [...actions].slice(0,2)) {
      button.disabled = $('contacts').disabled;
      button.title = button.disabled ? '当前会话忙碌或只读' : '';
    }
  }
  function view(people) {
    directory.hidden = !people;
    document.body.classList.toggle('people-view',people);
    $('show-people').setAttribute('aria-pressed',String(people));
    $('show-chats').setAttribute('aria-pressed',String(!people));
    $('room-info').hidden = people;
    $('back-chat').hidden = !people;
    filter.value = '';
    filter.placeholder = people ? '搜索联系人' : '搜索会话或成员';
    filter.setAttribute('aria-label',filter.placeholder);
    for (const row of $('members').children) {
      row.removeAttribute('aria-current');
      row.title = (people ? '查看' : '编辑') + row.querySelector('.member-label').firstChild.textContent;
    }
    filterRows();
    profile();
  }
  $('show-people').onclick = () => view(true);
  $('show-chats').onclick = $('back-chat').onclick = () => view(false);
  function select(role) {
    if (directory.hidden) return ctx.openRole(role);
    contactId = role.id;
    profile();
    ctx.sidebar(false);
  }
  function refreshMembers() {
    $('welcome-faces').replaceChildren(...state().roles.slice(0,6).map(avatar));
    for (const old of $('conversations').querySelectorAll('.mosaic')) old.replaceWith(mosaic());
    profile();
    filterRows();
  }

  function grid() {
    const list = $('member-grid'), search = $('member-filter').value;
    list.replaceChildren();
    if (!search || matches('我',search)) {
      const me = action('我','user',()=>{inspector.close();$('open-personal').click();});
      me.firstElementChild.replaceWith(avatar({name:'我'}));
      list.append(me);
    }
    for (const role of state().roles) {
      if (!matches(role.name+' '+role.title,search)) continue;
      const node = element('button');
      node.append(avatar(role),element('span','',role.name));
      node.title = '查看' + role.name;
      node.onclick = () => {
        inspector.close();
        contactId = role.id;
        view(true);
      };
      list.append(node);
    }
    if (!list.childElementCount) list.append(element('small','','没有匹配的成员'));
    if (!search) {
      const add = action('添加','plus',()=>{inspector.close();$('add-role').click();});
      add.disabled = $('add-role').disabled;
      list.append(add,action('调整','members',()=>{inspector.close();$('cast-members').click();}));
    }
  }
  $('member-filter').oninput = grid;
  $('room-info').onclick = () => {
    $('member-filter').value = '';
    $('info-room').textContent = state().room.name;
    $('info-rename').querySelector('span').textContent = $('conversation-title').textContent;
    grid();
    inspector.showModal();
  };
  $('aside-chat').addEventListener('click',e=>{
    const dialog = $('aside-chat');
    if (e.target === dialog && !directory.hidden && e.clientX < dialog.getBoundingClientRect().left) dialog.close();
  });
  inspector.onclick = e => {
    const bounds = inspector.getBoundingClientRect();
    if (e.target === inspector && (e.clientX < bounds.left || e.clientY < bounds.top)) inspector.close();
  };
  for (const [id,selector] of [['info-rename','.conversation-rename'],['info-delete','.conversation-remove']]) {
    $(id).onclick = () => {
      inspector.close();
      $('conversations').querySelector('[aria-current]')?.closest('.conversation').querySelector(selector).click();
    };
  }
  for (const shortcut of document.querySelectorAll('[data-open]')) {
    shortcut.onclick = () => {
      if (inspector.open) inspector.close();
      $(shortcut.dataset.open).click();
    };
  }
  return {refreshMembers,select,decorate,updatePreview,filterRows,syncControls,profile,showChat:()=>view(false)};
}
