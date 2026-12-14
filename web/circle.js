

export const $ = id=>document.getElementById(id);
export function el(tag,text,cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent=text;
  if (cls) node.className=cls;
  return node;
}
export function button(text,fn,cls) {
  const b=el('button',text,cls);
  b.type='button';
  b.onclick=fn;
  return b;
}
export function input(type,value='') {
  const field=el('input');
  field.type=type;
  field.value=value;
  return field;
}
export function select(options,value) {
  const field=el('select');
  for (const [id,label] of options) field.add(new Option(label,id));
  if (value!=null) field.value=value;
  return field;
}
export function field(text,control) {
  const label=el('label',text);
  label.append(control);
  return label;
}
export const note=text=>el('p',text,'circle-note');
export function row(...items) {
  const r=el('div','','choice-row');
  r.append(...items);
  return r;
}
export function panel(title) {
  $('table-dialog').close();
  const dialog=$('circle-dialog');
  $('circle-title').textContent=title;
  const body=$('circle-content');
  body.replaceChildren();
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop=0;
  return body;
}
export function closePanel() { $('circle-dialog').close(); }

export function partsOf(text,style) {
  if (style==='one' || /```|~~~|^\s*(?:\||#|[-*+] |\d+[.)、])/m.test(text)) return [text];
  const parts=text.split(style==='short' ? /\n+|(?<=[。！？])(?=\S)/u : /\n{2,}/).map(t=>t.trim()).filter(Boolean);
  return parts.length>4 ? [...parts.slice(0,3),parts.slice(3).join('\n')] : parts;
}

export function scopeFor(room,chat,role,history) {
  const topic = room.topics?.[chat]?.at(-1);
  const access = room.access?.[role?.id];
  const start = Math.max(topic?.at ?? 0, access?.starts?.[chat] ?? 0);
  const omit = new Set(room.omitted[chat]);
  const visible = history.filter((m,i)=>i>=start && !omit.has(i));
  const blank = topic?.blank;
  const facts = blank ? [] : access ? room.facts.filter(f=>f.time>=access.time &&
    (!f.source || f.source.index >= (access.starts[f.source.chat] ?? 0))) : room.facts;
  const scoped = blank || access ? {...room,facts,privateNotes:{},chatProfiles:{}} : room;
  return {visible,scoped,blank,access,start};
}

export function initCircle(ctx) {
  const {state}=ctx;
  let quote;
  function cite(m,index) {
    const {room,selectedChat}=state();
    if (room.omitted[selectedChat]?.includes(index)) return ctx.report('原话已更正或忘记，无法引用。');
    quote={m,index};
    const bar=$('quote-bar');
    bar.hidden=false;
    bar.replaceChildren(el('span',m.name+' · '+m.text),button('取消引用',clear));
    $('draft').focus();
  }
  function clear() { quote=undefined; $('quote-bar').hidden=true; $('quote-bar').replaceChildren(); }
  function actions(m,index) {
    const {roles,messages,partial}=state();
    if (partial) return;
    const body=panel('消息操作');
    const card=el('div',m.text.slice(0,500),'circle-card');
    body.append(card,button('引用追问',()=>{closePanel();cite(m,index);},'primary'));
    const copy=async text=>{
      try {await navigator.clipboard.writeText(text);closePanel();ctx.report('已复制');}
      catch {const t=el('textarea');t.value=text;body.append(t);t.select();}
    };
    body.append(button('复制原文',()=>copy(m.text)));
    if (m.batch) body.append(button('复制整组',()=>copy(messages.filter(x=>x.batch===m.batch).map(x=>x.text).join('\n'))));
    if (roles.some(r=>r.id===m.roleId)) body.append(button('私下问他',()=>{closePanel();ctx.private(m.roleId,true);}));
    body.append(button('搜索房间消息',search));
    ctx.moreActions?.(body,m,index);
  }
  function decorate(item,header,m,index) {
    const more=button('•••',()=>actions(m,index),'more-action');
    more.setAttribute('aria-label','消息操作');
    header.append(more);
    item.oncontextmenu=e=>{ if (!getSelection()?.toString()) {e.preventDefault();actions(m,index);} };
    let hold;
    item.onpointerdown=e=>{if(e.pointerType==='touch' && !e.target.closest('button')) hold=setTimeout(()=>actions(m,index),550);};
    item.onpointermove=item.onpointerup=item.onpointercancel=()=>clearTimeout(hold);
    const {room,selectedChat}=state();
    if (room.topics?.[selectedChat]?.some(t=>t.at===index)) item.classList.add('topic-start');
  }
  function search() {
    const {room,conversations,messages,selectedChat}=state();
    const body=panel('搜索房间消息');
    const query=input('search'), date=input('date');
    const by=select([['','所有人'],['me','我'],...state().roster.filter(r=>room.members.includes(r.id)).map(r=>[r.id,r.name])]);
    const list=el('div','','circle-results');
    const chats=conversations.filter(c=>c.roomId===room.id);
    const info=note('');
    body.append(field('关键词',query),field('发言者',by),field('日期',date),info,list);
    function render() {
      const term=query.value.trim().toLowerCase();
      let count=0,skipped=0;
      list.replaceChildren();
      for (const chat of chats) {
        let history;
        try {history=chat.id===selectedChat?messages:ctx.readHistory(chat.id);} catch {skipped++;continue;}
        if (!Array.isArray(history)) {skipped++;continue;}
        const hidden=new Set(room.omitted[chat.id]);
        for(let index=history.length-1;index>=0;index--) {
          const m=history[index];
          if (hidden.has(index) || (by.value && (m.roleId || 'me')!==by.value)) continue;
          const when=new Date(m.time);
          if (date.value && when.toLocaleDateString('sv-SE')!==date.value) continue;
          const pos=m.text.toLowerCase().indexOf(term);
          if (pos<0 || ++count>100) continue;
          const card=el('div','','circle-card');
          card.append(note(chat.title+' · '+m.name+' · '+when.toLocaleString()),el('p',m.text.slice(Math.max(0,pos-32),pos+100)),
            row(button('定位原话',()=>{closePanel();ctx.jump({chat:chat.id,index});}),
              button('去原会话引用',async()=>{closePanel();await ctx.jump({chat:chat.id,index});if(state().selectedChat===chat.id)cite(state().messages[index],index);})));
          list.append(card);
        }
      }
      info.textContent=count+' 条结果'+(count>100?'，展示前 100 条':'')+(skipped?'，跳过 '+skipped+' 个不完整会话':'');
    }
    query.oninput=date.onchange=by.onchange=render;
    render();query.focus();
  }
  $('find-messages').onclick=search;
  document.addEventListener('keydown',event=>{
    if (!(event.ctrlKey||event.metaKey)||event.key.toLowerCase()!=='f'||document.querySelector('dialog[open]')||state().busy||state().partial) return;
    event.preventDefault();ctx.sidebar(false);search();
  });
  $('topic-open').onclick=()=>{
    const body=panel('开始新话题');
    const blank=input('checkbox'); blank.checked=true;
    body.append(note('保留旧消息供搜索。后续发言、摘要、追问和问候从分隔线后开始。'),
      field('本话题不带长期记忆、角色档案和个人附件',blank),
      button('开始新话题',()=>{
        const {room,selectedChat,messages}=state();
        const list=(room.topics?.[selectedChat]??[]).filter(t=>t.at<messages.length);
        ctx.updateRoom({...room,topics:{...room.topics,[selectedChat]:[...list,{at:messages.length,blank:blank.checked}]}});
        clear();ctx.endMeeting();$('retries').replaceChildren();closePanel();ctx.report('已开启新话题，旧记录仍可搜索。');
      },'primary'));
  };
  $('circle-settings').onclick=()=>{
    const {roles,room}=state();
    const body=panel('聊天偏好');
    const greet=input('checkbox');greet.checked=!!room.welcome;
    body.append(field('新成员入场或空会话时，让一人主动开场',greet),note('需要同时开启主动聊天，遵循作息、免打扰和预算。'));
    const styles=roles.map(r=>{
      const s=select([['normal','偶尔连发'],['short','喜欢短句'],['one','一条说完']],room.styles?.[r.id]||'normal');
      body.append(field(r.name+' · 消息习惯',s));
      return [r.id,s];
    });
    const extra=ctx.preferences?.(body);
    body.append(button('保存偏好',()=>{
      const invalid=body.querySelector('input:invalid');
      if (invalid) return invalid.reportValidity();
      ctx.updateRoom({...room,welcome:greet.checked,styles:Object.fromEntries(styles.map(([id,s])=>[id,s.value])),...extra?.()});
      closePanel();
    },'primary'));
  };
  return {decorate,clear,get quote(){return quote;},search};
}
