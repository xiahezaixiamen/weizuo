import {store as localStorage} from './database.js';
import {$,el,field,note,panel,closePanel,input,select,button,row} from './circle.js';
const storage='weizuo.appointments';
const all=()=>JSON.parse(localStorage.getItem(storage)||'[]');
const save=items=>localStorage.setItem(storage,JSON.stringify(items));
export function clearDates(chat) {
  if (localStorage.getItem(storage)) save(all().filter(d=>d.chat!==chat));
}
const localTime=time=>{
  const d=new Date(time);
  return new Date(time-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
};
function suggested(text) {
  const now=new Date();
  const delay=text.match(/(\d+)\s*(分钟|小时)后/);
  if (delay && Number(delay[1])<=8760) return Date.now()+Number(delay[1])*(delay[2]==='小时'?60:1)*60000;
  const day=text.match(/周([一二三四五六日天])/);
  if (day) now.setDate(now.getDate()+((('日一二三四五六天'.indexOf(day[1])-now.getDay()+7)%7)||7));
  else if (/明天|明早|明晚/.test(text)) now.setDate(now.getDate()+1);
  const clock=text.match(/(\d{1,2}|十[一二]?|[一二三四五六七八九])\s*(?:点|[:：])(半|\d{1,2})?/);
  let h=clock ? Number(clock[1])||'零一二三四五六七八九十'.indexOf(clock[1]) : 9;
  if (h<0) h=clock[1]==='十一'?11:12;
  if (/下午|晚上|明晚|今晚/.test(text)&&h<12) h+=12;
  now.setHours(h,clock?.[2]==='半'?30:Number(clock?.[2])||0,0,0);
  if (now.getTime()<=Date.now()) now.setDate(now.getDate()+1);
  return now.getTime();
}
export function initDates(ctx) {
  const {state}=ctx;
  const bar=$('due-bar');
  function render() {
    const {conversations}=state();
    const due=all().filter(d=>d.due && conversations.some(c=>c.id===d.chat));
    bar.hidden=!due.length;
    if (due.length) bar.replaceChildren(el('span',due.length+' 项约定到期'),button('查看约定',()=>list(true)));
  }
  function change(id,patch) {
    save(all().flatMap(d=>d.id!==id?[d]:patch?[{...d,...patch}]:[]));
    render();
  }
  function list(global=false) {
    const {room,roles,conversations,selectedChat}=state();
    const body=panel(global?'已到期的约定':'本房间的约定');
    const entries=all().filter(d=>global?d.due:d.room===room.id);
    body.append(button('新建约定',()=>edit($('draft').value),'primary'),
      note('使用设备本地时间。退出后不会准时运行，重新打开时补一次。固定提醒不调用模型。'));
    for(const d of entries) {
      const chat=conversations.find(c=>c.id===d.chat);
      if (!chat) continue;
      const item=el('div','','circle-card');
      item.append(note(chat.title+' · '+d.name+' · '+(d.done?'已完成':d.paused?'已暂停':d.due?'已到期':'等待中')),
        el('strong',d.text),note(new Date(d.due||d.time).toLocaleString()+(d.days?' · 每 '+d.days+' 天':'')));
      const actions=row(button('回到会话',async()=>{closePanel();await ctx.changeConversation(d.chat);}),
        button('完成',()=>{change(d.id,{done:!d.days,due:0});list(global);}),
        button(d.done?'重新开启':d.paused?'恢复':'暂停',()=>{change(d.id,{paused:d.done?false:!d.paused,due:0,done:false});list(global);}),
        button('取消约定',()=>{change(d.id,null);list(global);},'danger'));
      if(d.chat===selectedChat) actions.append(button('改期',()=>edit(d.text,d.role,d)));
      item.append(actions);body.append(item);
    }
  }
  function edit(text='',id,previous) {
    const {roles,room,selectedChat}=state();
    const body=panel('确认约定');
    const memo=el('textarea');memo.value=text.slice(0,500);memo.maxLength=500;
    const time=input('datetime-local',localTime(previous?.time||suggested(text)));
    const who=select(roles.map(r=>[r.id,r.name]),id||roles[0]?.id);
    const days=input('number',previous?.days||0);days.min=0;days.max=365;
    const mode=select([['local','本机提醒 · 免费'],['ask','由角色在当前群聊公开问候 · 按量计费']],previous?.mode||'local');
    const warning=note('');
    body.append(field('提醒内容',memo),field('谁来提醒',who),field('首次时间',time),field('每隔几天重复（0 为单次，7 为每周）',days),field('方式',mode),
      note('约定明文保存在本机，绑定当前会话。角色问候将把提醒内容交给 DeepSeek 并在群内公开，仅原会话在前台且主动聊天允许时尝试，否则只在本机提示。'),warning,
      button('保存约定',()=>{
        const when=new Date(time.value).getTime(),role=roles.find(r=>r.id===who.value);
        if (!memo.value.trim()||!role||!(when>Date.now())||!days.checkValidity()) return warning.textContent='请核对内容、角色、未来时间和重复间隔。';
        const entry={created:Date.now(),origin:state().messages.length,paused:!!previous?.paused,done:!!previous?.done,id:previous?.id||crypto.randomUUID(),room:room.id,chat:selectedChat,text:memo.value.trim(),role:role.id,name:role.name,time:when,days:Number(days.value),mode:mode.value};
        const rest=all().filter(d=>d.id!==entry.id);
        if (rest.some(d=>!d.done&&d.chat===selectedChat&&d.text===entry.text&&d.role===role.id&&d.time===when)) return warning.textContent='已有相同约定。';
        save([...rest,entry]);render();list();
      },'primary'));
  }
  function tick() {
    const {conversations,selectedChat,room,roles}=state();
    if (!room) return;
    for (const d of all()) {
      if (d.paused||d.done||d.time>Date.now()||(!d.days&&d.due)||!conversations.some(c=>c.id===d.chat&&c.roomId===d.room)) continue;
      const next=new Date(d.time);
      if (d.days) do {next.setDate(next.getDate()+d.days);} while (next.getTime()<=Date.now());
      change(d.id,{due:d.time,time:next.getTime()});
      ctx.notify();
      if (d.mode==='ask' && d.chat===selectedChat && !document.hidden && !document.querySelector('dialog[open]')) {
        const role=roles.find(r=>r.id===d.role);
        if(role && (!room.access?.[role.id] || room.access[role.id].time<=d.created) && (room.topics?.[selectedChat]?.at(-1)?.at??0)<=d.origin) ctx.initiate({roomId:room.id,limit:1,seed:{label:'约定提醒',text:'按约定问候用户，只提及以下内容：'+d.text}},[role]);
      }
    }
    render();
  }
  function check() {
    if (navigator.locks) navigator.locks.request('weizuo.dates',{ifAvailable:true},lock=>{if(lock) tick();});
    else tick();
  }
  $('appointments').onclick=()=>list();
  window.addEventListener('storage',e=>{if(e.key===storage)render();});
  setInterval(check,10000);
  document.addEventListener('visibilitychange',check);
  return {edit,check};
}
