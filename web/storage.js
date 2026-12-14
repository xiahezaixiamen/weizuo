import {store as localStorage, postgres} from './database.js';
// The synchronous tail keeps recent sends durable even when a tab closes during
// compaction. Publish references only after the IndexedDB transaction commits.
const pageSize=256;
const cache=new Map(), archiving=new Set();
let opening;

async function database() {
  return opening ??= new Promise((resolve,reject)=>{
    const req=indexedDB.open('weizuo-pages',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('pages');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function transact(mode,work) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('pages',mode);
    work(tx.objectStore('pages'));
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error);
  });
}

async function put(pages) {
  const ids=pages.map(()=>crypto.randomUUID());
  await transact('readwrite',store=>pages.forEach((p,i)=>store.put(p,ids[i])));
  pages.forEach((p,i)=>cache.set(ids[i],p));
  return ids;
}
export function retire(ids) {
  const used=ids.filter(Boolean);
  if (!used.length) return;
  for (const id of used) cache.delete(id);
  transact('readwrite',store=>used.forEach(id=>store.delete(id))).catch(()=>{});
}
function get(id) {
  if (!cache.has(id)) throw new Error('找不到本机存储分段，请检查备份。');
  return cache.get(id);
}

// Recovery stays separate from the live message list to preserve source indexes.
export function partialHistory(value) {
  if (!Array.isArray(value?.pages) || !Array.isArray(value.tail) || value.pages.every(id=>cache.has(id))) return;
  return {fragments:value.pages.flatMap(id=>cache.get(id) ?? []).concat(value.tail)};
}

export async function warmPages(saved,historyKey) {
  const ids=new Set();
  for (const {id} of saved?.items ?? [{id:'legacy'}]) {
    const raw=localStorage.getItem(historyKey(id));
    if (raw?.startsWith('{"pages":')) for (const page of JSON.parse(raw).pages) ids.add(page);
  }
  for (const room of saved?.rooms ?? []) for (const p of Object.values(room.chatProfiles ?? {})) {
    if (p.indexPage) ids.add(p.indexPage);
  }
  if (ids.size) await transact('readonly',store=>{
    for (const id of ids) {
      const r=store.get(id);
      r.onsuccess=()=>{if (r.result != null) cache.set(id,r.result);};
    }
  }).catch(()=>{ /* Keep unaffected conversations and the recovery view accessible. */ });
}

export function expandHistory(value) {
  return value?.pages && Array.isArray(value.tail) ? value.pages.flatMap(get).concat(value.tail) : value;
}
export async function packHistory(messages, pages=[]) {
  if (postgres) return messages;
  const tail=messages.slice(pages.length*pageSize);
  if (tail.length<pageSize+64) return pages.length ? {pages,tail} : tail;
  const chunks=[];
  let offset=0;
  while (offset+pageSize+64<=tail.length) {
    chunks.push(tail.slice(offset,offset+pageSize));
    offset+=pageSize;
  }
  const added=await put(chunks);
  return {pages:pages.concat(added),tail:tail.slice(offset)};
}

export function writeHistory(key,messages) {
  const previous=localStorage.getItem(key);
  const pages=previous?.startsWith('{"pages":') ? JSON.parse(previous).pages : [];
  if (pages.length && (!cache.has(pages.at(-1)) || pages.length*pageSize>messages.length)) throw new Error('本机记录已变化，请刷新。');
  const tail=pages.length ? messages.slice(pages.length*pageSize) : messages;
  const raw=JSON.stringify(pages.length ? {pages,tail} : tail);
  localStorage.setItem(key,raw);
  if (postgres || tail.length<pageSize+64 || archiving.has(key)) return;
  archiving.add(key);
  packHistory(messages,pages).then(result=>{
    try {
      if (localStorage.getItem(key)===raw) {
        localStorage.setItem(key,JSON.stringify(result));
        return;
      }
    } catch { /* The complete tail remains readable. */ }
    retire(result.pages.slice(pages.length));
  }).catch(()=>{}).finally(()=>archiving.delete(key));
}
export function removeHistory(key) {
  const raw=localStorage.getItem(key);
  localStorage.removeItem(key);
  if (raw?.startsWith('{"pages":')) retire(JSON.parse(raw).pages);
}

export async function packProfile(p) {
  if (postgres || !p?.seen || p.seen.length<14*1000 || p.indexPage) return p;
  const data=new Uint32Array(p.seen.length/7);
  for (let i=0;i<data.length;i++) data[i]=parseInt(p.seen.slice(i*7,i*7+7),36);
  const [indexPage]=await put([data]);
  return {docs:p.docs,indexPage};
}
export function expandProfile(p) {
  if (!p?.indexPage) return p;
  return {docs:p.docs,seen:Array.from(get(p.indexPage),v=>v.toString(36).padStart(7,'0')).join('')};
}
