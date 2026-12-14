import {requestAllowance} from './billing.js?v=20261212-pace';
import {field,select,input,note,el} from './circle.js';

export function limits(body,room) {
  const width=select([1,2,3,4,6,8,12].map(n=>[String(n),n+' 人']),String(room.width||4));
  const price=input('number',room.cap?String(room.cap/1e8):'');
  price.placeholder='留空不限额';price.min='0.000001';price.step='0.000001';price.max='1000';
  body.append(el('h3','并发与费用'),field('独立回答、投票同时请求人数',width),field('每轮文字请求预算（元）',price),
    note('按请求预留，余额不足或费用未知时暂停后续请求。群聊、私聊、游戏各自按轮计。持续讨论取较低上限，主动聊天还受每日限额约束，语音单独计费。'));
  return ()=>({width:Number(width.value),cap:Math.round(Number(price.value)*1e8)});
}
export function meter(room) {return {cap:room.cap||0,used:0,reserved:0};}
export function reserve(m,model,messages,output) {
  if (!m) return ()=>{};
  if (!m.cap) return cost=>{if(cost==null)m.unknown=true;else m.used+=cost;};
  const estimate=requestAllowance(messages,model,output).cost;
  if (estimate==null || m.unknown || m.used+m.reserved+estimate>m.cap)
    throw new Error('本轮剩余预算不足或费用未知，已暂停后续请求。');
  m.reserved+=estimate;
  return cost=>{
    m.reserved-=estimate;
    if (cost==null) m.unknown=true;
    else m.used+=cost;
  };
}
export async function pooled(items,room,signal,run) {
  const errors=[];
  let cursor=0;
  async function worker() {
    while (!signal.aborted && cursor<items.length) {
      const item=items[cursor++];
      try {await run(item);} catch(error) {errors.push(error.message);}
    }
  }
  await Promise.all(Array.from({length:Math.min(items.length,room.width||4)},worker));
  return [...new Set(errors)];
}
