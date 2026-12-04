'use strict';
(() => {
  const total=document.getElementById('checkin-total'), users=document.getElementById('checkin-participants'), status=document.getElementById('checkin-status');
  const prefix='psb:pending-copy:v1:', browserKey='psb:browser-id:v1';
  const active=['http:','https:'].includes(location.protocol);
  if(!active)return;
  const mem=new Map(); let bid,flushRunning=false,latest={total:0,participants:0};
  function browserId(){
    if(bid)return bid;
    try{bid=localStorage.getItem(browserKey);}catch{}
    if(!/^[0-9a-f-]{36}$/i.test(bid||'')){
      if (typeof crypto.randomUUID === 'function') bid=crypto.randomUUID();
      else {
        const bytes=crypto.getRandomValues(new Uint8Array(16));
        bytes[6]=(bytes[6]&15)|64;
        bytes[8]=(bytes[8]&63)|128;
        const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
        bid=hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
      }
      try{localStorage.setItem(browserKey,bid);}catch{}
    }
    return bid;
  }
  function show(data){
    if(!Number.isSafeInteger(data.total)||data.total<0||!Number.isSafeInteger(data.participants)||data.participants<0)throw new Error('Invalid counts');
    latest.total=Math.max(latest.total,data.total);
    latest.participants=Math.max(latest.participants,data.participants);
    total.textContent=latest.total.toLocaleString('zh-CN');
    users.textContent=latest.participants.toLocaleString('zh-CN');
    status.textContent=data.testMode?'测试模式，不计入正式统计。':'按成功复制去重，不代表实际发帖；人数按浏览器估算。';
  }
  function pending(){
    const events=new Map(mem);
    try{
      for(let i=0;i<localStorage.length;i+=1){
        const key=localStorage.key(i);
        if(key?.startsWith(prefix)){
          try{events.set(key,JSON.parse(localStorage.getItem(key)));}catch{}
        }
      }
    }catch{}
    return events;
  }
  function takeOut(key){
    mem.delete(key);
    try{localStorage.removeItem(key);}catch{}
  }
  async function request(url,opts={}){
    const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),10000);
    try{
      const res=await fetch(url,{...opts,signal:controller.signal,cache:'no-store'});
      if(!res.ok){const e=new Error('Statistics unavailable');e.status=res.status;throw e;}
      return res.json();
    }finally{clearTimeout(timer);}
  }
  async function flush(){
    if(flushRunning)return;
    flushRunning=true;
    try{
      for(const [key,event] of pending()){
        if(!event || typeof event!=='object'){takeOut(key);continue;}
        let response;
        try { response=await request('/api/copy-event',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(event)}); }
        catch(e){if(e.status===400){takeOut(key);continue;}throw e;}
        takeOut(key);show(response);
      }
    }catch{status.textContent='统计暂未同步，恢复连接后会重试。';}
    finally{flushRunning=false;}
  }
  async function refresh(){try{show(await request('/api/stats'));}catch{status.textContent='统计暂不可用，稍后重试。';}}
  window.psbStats={
    async recordCopy(text,mode,program){
      try{
        const normalized=text.normalize('NFKC').replace(/\s+/gu,' ').trim();
        const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(normalized));
        const contentHash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
        const event={browserId:browserId(),contentHash,mode,program,campaign:new URLSearchParams(location.search).get('campaign')||'default'};
        const key=prefix+event.browserId+':'+contentHash;
        mem.set(key,event);
        try{localStorage.setItem(key,JSON.stringify(event));}catch{}
        await flush();
      }catch{status.textContent='当前浏览器无法记录复制统计。';}
    }
  };
  const retry=()=>{void flush();void refresh();};
  window.addEventListener('online',retry);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)retry();});
  setInterval(()=>{if(!document.hidden)retry();},15000);
  retry();
})();
