import {$,button,field,input,select,el,panel,closePanel,row,note,scopeFor} from './circle.js';
import {outlook} from './life.js?v=20261212-pace';

const levels=[['all','全部公开历史'],['now','从现在开始'],['brief','指定背景和新消息']];
export function restrict(room,ids,mode,brief,ctx) {
  const {conversations,selectedChat,messages}=ctx.state();
  const access={...room.access};
  if (mode==='all') {
    for(const id of ids) delete access[id];
  } else {
    const starts={};
    for (const c of conversations.filter(c=>c.roomId===room.id)) {
      const history=c.id===selectedChat ? messages : ctx.readHistory(c.id);
      if (!Array.isArray(history) || ctx.state().partial) throw new Error('旧会话不完整，请先恢复记录。');
      starts[c.id]=history.length;
    }
    for (const id of ids) access[id]={time:Date.now(),starts,brief:mode==='brief'?brief:''};
  }
  return {...room,access};
}

export function preferences(ctx,body) {
  const {room,roles}=ctx.state();
  const mode=select(levels,room.joinMode||'all');
  const brief=el('textarea');
  brief.maxLength=600;
  brief.value=room.joinBrief || '';
  brief.placeholder='给以后加入的成员提供一段背景';
  mode.onchange=()=>{brief.hidden=mode.value!=='brief';brief.required=!brief.hidden;};
  mode.onchange();
  body.append(el('h3','新成员默认知情范围'),mode,brief,note('适用于新增角色和导入角色卡。重新入群时保留既有知情限制，除非另行选择。在「他眼里的我」可单独调整。'),
    el('h3','允许角色主动发私信'),note('勾选后可在一次群聊回答中另附一条私信，保留在联系人私聊中。'));
  const boxes=roles.map(r=>{
    const box=input('checkbox');box.checked=room.inbox?.includes(r.id) || false;
    body.append(field(r.name,box));return [r.id,box];
  });
  const extra=ctx.limits?.(body);
  return ()=>({joinMode:mode.value,joinBrief:mode.value==='brief'?brief.value.trim():'',
    inbox:boxes.filter(([,box])=>box.checked).map(([id])=>id),...extra?.()});
}

export function eyes(ctx,id) {
  const {roles,room,selectedChat,messages,busy}=ctx.state();
  if (busy) return ctx.report('请等本轮结束。');
  const body=panel('他眼里的我');
  const role=roles.find(r=>r.id===id) || roles[0];
  const who=select(roles.map(r=>[r.id,r.name]),role.id);
  who.onchange=()=>eyes(ctx,who.value);
  const {access,scoped,blank}=scopeFor(room,selectedChat,role,messages);
  const view=select(levels,access?(access.brief?'brief':'now'):'all');
  const brief=el('textarea');brief.maxLength=600;brief.value=access?.brief || '';
  brief.placeholder='背景资料，最多 600 字';
  view.onchange=()=>{brief.hidden=view.value!=='brief';};
  view.onchange();
  body.append(who,field('知情范围',view),brief,
    note(access?'起点 '+new Date(access.time).toLocaleString()+'。重新应用会从现在重新划线。':'可以参考过去的公开群聊和已授权记忆。'),
    button('应用知情范围',()=>{
      if(view.value==='brief'&&!brief.value.trim()) return brief.focus();
      try {ctx.updateRoom(restrict(room,[role.id],view.value,brief.value.trim(),ctx));eyes(ctx,role.id);}
      catch(e){body.append(note(e.message));}
    }));
  if (blank) body.append(note('当前话题已关闭长期记忆。以下仅展示本次可用的范围。'));
  const {metrics,count}=outlook(scoped,role.id,'');
  body.append(el('h3','相处印象 · 本机推算'),note('根据 '+count+' 次互动估计，不能当作用户事实。'),
    el('div',Object.entries(metrics).map(([k,v])=>k+' '+v).join('　'),'circle-card'));
  const jump=(label,source)=>button(label,()=>{
    closePanel();$('profile').close();$('address-book').close();ctx.jump(source);
  });
  if (!blank && !access && room.privateNotes[role.id]) body.append(el('h3','手写长期记忆'),el('div',room.privateNotes[role.id],'circle-card'));
  for (const [title,filter] of [
    ['个人授权',f=>f.scope==='user' && f.audience.includes(role.id)],
    ['角色摘记',f=>f.scope==='role' && f.owner===role.id],
    ['全房间共识',f=>f.scope==='room'],
    ['角色在互动中的回应',f=>f.scope==='exchange' && f.owner===role.id]
  ]) {
    const facts=scoped.facts.filter(filter).reverse();
    body.append(el('h3',title+' · '+facts.length));
    for (const f of facts.slice(0,60)) {
      const card=el('div',f.text,'circle-card');
      const audience=f.scope==='room'?'全房间':f.audience?.map(id=>ctx.state().roster.find(r=>r.id===id)?.name).join('、')||role.name;
      card.append(note(new Date(f.time).toLocaleString()+' · '+audience));
      if(f.source) card.append(jump('查看来源',f.source));
      const last=messages.findLastIndex(m=>m.roleId===role.id && m.usedFacts?.includes(f.id));
      if(last>=0) card.append(jump('本会话最近一次提供给模型',{chat:selectedChat,index:last}));
      body.append(card);
    }
  }
  body.append(note('显示可参考的记录，每类最近 60 条。模型实际使用原因未知。'),
    button('去记忆宫殿更正或忘记',()=>{closePanel();$('profile').close();$('address-book').close();$('open-library').click();}));
}
