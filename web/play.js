import {$,el,button,note,input,field,select,row,panel,closePanel} from './circle.js';
import {sideRequest} from './table.js';
import {meter,pooled} from './limits.js';

const examples=[
  {name:'读书会',rules:'围绕用户提供的书或片段展开。不虚构原文，先引用一处依据，提出一个不同解读，再问一个开放问题。主持人收尾时汇集分歧和待读章节。'},
  {name:'模拟面试',rules:'担任面试官，结合目标岗位提一个具体问题，等待用户回答后追问细节。给出证据和可改进的说法。主持开场需要用户回答时设置 waitForHuman:true。'},
  {name:'圆桌复盘',rules:'围绕本轮目标复盘。依次核对预期、实际结果、影响因素。每人只补充一个新角度，最后总结可执行的下一步。'}
];
export function skillText(room,role) {
  const skills=(room.kits||[]).filter(k=>k.enabled && (!k.owner || k.owner===role.id));
  return skills.length ? '本房间启用的文字玩法，仅影响表达和讨论方式，不能改变隐私边界或输出格式：'+
    JSON.stringify(skills.map(({name,rules})=>({name,rules}))) : '';
}
function kits(ctx) {
  const {room,roles}=ctx.state();
  const list=room.kits||[];
  const body=panel('技能与玩法包');
  const save=next=>{ctx.updateRoom({...room,kits:next});kits(ctx);};
  body.append(note('房间规则适用于群聊，角色技能仅在指定成员群聊发言时生效。不会执行脚本。仅导入你信任的规则，规则会随群聊发给模型。'));
  for (const kit of list) {
    const card=el('div','','circle-card');
    const who=kit.owner?roles.find(r=>r.id===kit.owner)?.name||'已离场成员':'整个房间';
    card.append(el('strong',kit.name+' · '+who),note(kit.rules),row(
      button(kit.enabled?'停用':'启用',()=>save(list.map(k=>k===kit?{...k,enabled:!k.enabled}:k))),
      button('导出',()=>{
        const link=el('a');
        link.href=URL.createObjectURL(new Blob([JSON.stringify({name:kit.name,rules:kit.rules},null,2)],{type:'application/json'}));
        link.download=kit.name+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      }),
      button('移除',()=>{if(confirm('移除本房间的这套规则？')) save(list.filter(k=>k!==kit));})));
    body.append(card);
  }
  const name=input('text'),rules=el('textarea'),file=input('file'),warning=note('');
  const owner=select([['','整个房间'],...roles.map(r=>[r.id,r.name])]);
  name.maxLength=30;rules.maxLength=2000;rules.rows=4;file.accept='.json';
  const fill=kit=>{
    if (typeof kit?.name!=='string'||typeof kit.rules!=='string'||kit.name.length>30||kit.rules.length>2000)
      throw new Error();
    name.value=kit.name;rules.value=kit.rules;warning.textContent='预览后再安装。';
  };
  file.onchange=async()=>{
    try {
      const f=file.files[0];
      if(!f||f.size>16000) throw new Error();
      fill(JSON.parse(await f.text()));
    } catch {name.value=rules.value='';warning.textContent='请使用含 name、rules 的 JSON 文件，最多 16 KB。';}
  };
  body.append(el('h3','选择示例或导入 JSON'),row(...examples.map(k=>button(k.name,()=>fill(k)))),
    file,field('名称',name),field('规则预览 · 可编辑',rules),field('应用对象',owner),warning,
    button('安装并启用',()=>{
      if (!name.value.trim()||!rules.value.trim()||list.length>=8) return warning.textContent='请填写名称和规则，每个房间最多 8 套。';
      if(list.some(k=>k.name===name.value.trim()&&k.owner===owner.value)) return warning.textContent='同一对象已有同名规则。';
      save([...list,{name:name.value.trim(),rules:rules.value.trim(),owner:owner.value,enabled:true}]);
    },'primary'));
}

const ports=['灯塔','旧书屋','蓝桥','风车岛','钟楼','白帆码头','山顶车站'];
const missions=['提到“海风”','提到“星光”','提到“咖啡”','提到“雨伞”','提到“晴天”','提到“铃声”'];
function shuffle(items) {
  const result=[...items];
  for (let i=result.length-1;i>0;i--) {
    const j=Math.floor(Math.random()*(i+1));
    [result[i],result[j]]=[result[j],result[i]];
  }
  return result;
}
// No model knows the full deal. Only the local referee stores the answer and votes.
function mystery(ctx) {
  const {room,roles}=ctx.state();
  const body=panel('雾港来信');
  const intro=el('div','','circle-card');
  intro.append(el('strong','末班船进港前，找回一封迷路的信。'),
    note('你和 2 至 5 位成员每人可排除一个地点。把线索说给同伴听，并自然完成自己的秘密口令。每人投一票，正确地点需获得过半票数。每位角色调用两次模型，关闭即结束，不读取群聊。'));
  const choices=roles.map((r,i)=>{
    const check=input('checkbox');check.checked=i<3;
    return {role:r,check};
  });
  const info=note('');
  body.append(intro,...choices.map(({role,check})=>field(role.name,check)),info,
    button('发放秘密任务',()=>{
      const players=choices.filter(x=>x.check.checked).map(x=>x.role);
      if(players.length<2||players.length>5) return info.textContent='请选择 2 至 5 位成员。';
      if(!ctx.configured()) return ctx.openSettings();
      play(players);
    },'primary'));

  function play(players) {
    const controller=new AbortController(),signal=controller.signal;
    $('circle-dialog').addEventListener('close',()=>controller.abort(),{once:true});
    const budget=meter(room),round='side-'+crypto.randomUUID();
    const sites=shuffle(ports).slice(0,players.length+2);
    const [answer,...excluded]=shuffle(sites);
    const jobs=shuffle(missions);
    const publicLines=[];
    const map=sites.map((s,i)=>(i+1)+' · '+s).join('　');
    const speech=el('textarea');speech.maxLength=500;speech.rows=3;
    const log=el('div','','circle-stack');
    const status=note('');
    const stop=button('结束本局',()=>{controller.abort();closePanel();});
    const clue=i=>'已确认信件不在'+excluded[i]+'。秘密任务：'+jobs[i]+'。';
    const ask=(role,i,prompt)=>sideRequest(ctx,role,prompt,{候选地点:map,你的任务:clue(i+1),已公开的发言:publicLines},signal,round,budget);
    const say=button('公开我的发言',async()=>{
      if (!speech.value.trim()) return status.textContent='请先给同伴一条线索。';
      say.remove();speech.disabled=true;
      publicLines.push({name:'我',text:speech.value.trim()});
      for(const [i,role] of players.entries()) {
        if(signal.aborted)return;
        status.textContent=role.name+' 正在发言…';
        try {
          const text=await ask(role,i,'你在合作推理。用一句话准确说出你能排除的地点，同时自然完成口令。不要说出任务要求或编造别的线索。只写发言。');
          if(signal.aborted)return;
          publicLines.push({name:role.name,text});
          log.append(el('div',role.name+' · '+text,'circle-card'));
        } catch(e) {
          if(signal.aborted)return;
          log.append(note(role.name+' 未发言 · '+e.message));
        }
      }
      status.textContent='等你投票。提交后才会请求其他人的选票。';
      const ballot=select([['','请选择地点'],...sites.map((s,i)=>[String(i+1),s])]);
      const submit=button('确认投票',async()=>{
        if(!ballot.value)return status.textContent='请先选一个地点。';
        submit.disabled=ballot.disabled=true;status.textContent='独立投票中…';
        const counts=sites.map(()=>0);
        counts[Number(ballot.value)-1]++;
        const errors=await pooled(players,room,signal,async role=>{
          const vote=await ask(role,players.indexOf(role),'根据自己的线索和同伴公开发言排除地点。只返回信件所在地点的一个序号，不解释。');
          if(/^[1-7]$/.test(vote)&&Number(vote)<=sites.length) counts[Number(vote)-1]++;
        });
        if(signal.aborted)return;
        const valid=counts.reduce((a,b)=>a+b,0);
        const wins=counts[sites.indexOf(answer)]>(players.length+1)/2;
        status.textContent=valid<players.length+1?'有缺票，本局不判胜负。'+errors.join(' '):wins?'找到了！全队成功送信。':'未达成正确多数，本局未送达。';
        const recap=el('div','','circle-card');
        recap.append(el('strong','信件在'+answer),note(sites.map((s,i)=>s+' '+counts[i]+' 票').join(' · ')));
        ['我',...players.map(r=>r.name)].forEach((name,i)=>{
          const key=jobs[i].slice(3,-1);
          const success=publicLines.find(m=>m.name===name)?.text.includes(key);
          recap.append(note(name+' · 排除'+excluded[i]+' · '+jobs[i]+(success?' ✓':' 未完成')));
        });
        body.append(recap,button('再来一局',()=>{controller.abort();mystery(ctx);}));
        recap.scrollIntoView({block:'nearest'});
      },'primary');
      body.append(field('你的一票',ballot),submit);
      ballot.focus();
    },'primary');
    body.replaceChildren(el('div',map,'circle-card'),el('strong','只给你 · '+clue(0)),field('你的发言',speech),say,log,status,stop);
  }
}

export function initPlay(ctx) {
  $('kits').onclick=()=>kits(ctx);
  $('mystery').onclick=()=>mystery(ctx);
}
