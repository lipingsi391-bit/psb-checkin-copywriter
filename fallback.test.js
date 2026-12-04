'use strict';
const {test}=require('node:test'), a=require('node:assert/strict'), fs=require('node:fs');
const path=require('node:path'),net=require('node:net'),os=require('node:os'),vm=require('node:vm');
const {once}=require('node:events'),{spawn}=require('node:child_process'),{randomUUID,webcrypto}=require('node:crypto');
const inv=require('./fallback-library.json');
const totalInventory=inv.length;
const openingMBA=inv.filter(x=>x.mode==='opening'&&x.program==='MBA').length;
const graduatingDBA=inv.filter(x=>x.mode==='graduation'&&x.program==='DBA').length;
const {createPostgres}=require('./fallback-store.js');
const input=(program='MBA',mode='opening',requestId=randomUUID())=>({mode,program,requestId});
async function start(dir,extra={}){
 const sock=net.createServer().listen(0,'127.0.0.1');await once(sock,'listening');
 const port=sock.address().port;await new Promise(r=>sock.close(r));
 const p=spawn(process.execPath,[path.join(__dirname,'server.js')],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),DATA_DIR:dir,RENDER:'false',NODE_ENV:'development',PSB_STATS_DATABASE_URL:'',PSB_STATS_TEST_MODE:'',STATS_TOKEN:'test',ARK_API_KEY:'',ARK_MODEL:'',...extra},stdio:['ignore','pipe','inherit']});
 await Promise.race([once(p.stdout,'data'),once(p,'exit').then(([c])=>{throw Error('server exited '+c)})]);
 const host='http://127.0.0.1:'+port;
 const req=async (url,event)=>{const r=await fetch(host+url,event===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(event)});return [r.status,await r.json()];};
 return {req,async close(){p.kill();await once(p,'exit');},host};
}
test('HTTP allocates once under concurrent requests, replays across restart, and exhausts only that group',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'psb-fallback-http-'));
 const requests=Array.from({length:openingMBA+1},()=>input()).flatMap(x=>[x,x]);
 let app=await start(dir);
 try{
   a.equal((await app.req('/api/fallback-status'))[0],401);
   a.equal((await app.req('/api/fallback-status?token=test'))[1].total,totalInventory);
   a.equal((await app.req('/api/fallback',{...requests[0],mode:'else'}))[0],400);
   a.equal((await fetch(app.host+'/fallback-library.json')).status,404);
   const outcomes=await Promise.all(requests.map(x=>app.req('/api/fallback',x)));
   const fresh=outcomes.filter(row=>row[1].replay===false).map(row=>row[1]);
   a.equal(fresh.length,openingMBA);a.equal(new Set(fresh.map(row=>row.id)).size,openingMBA);
   a.equal(outcomes.filter(x=>x[0]===409).length>=1,true);
   const picked=outcomes.find(x=>x[0]===200)[1];
   const winner=requests[outcomes.findIndex(x=>x[0]===200)];
   a.equal((await app.req('/api/fallback',{...winner,program:'DBA'}))[1].error,'REQUEST_SELECTION_MISMATCH');
   a.equal((await app.req('/api/fallback',input()))[1].error,'FALLBACK_EXHAUSTED');
   a.equal((await app.req('/api/fallback',input('MBA','graduation')))[0],200);
   a.equal((await app.req('/api/stats'))[1].total,0);
   await app.close();app=await start(dir);
   const replay=(await app.req('/api/fallback',winner))[1];
   a.equal(replay.id,picked.id);a.equal(replay.content,picked.content);a.equal(replay.replay,true);
   a.equal((await app.req('/api/fallback-status?token=test'))[1].total,totalInventory-openingMBA-1);
   await app.close();app=await start(dir,{NODE_ENV:'staging'});
   const preview=(await app.req('/api/fallback',requests[0]))[1];
   a.equal(preview.testMode,true);a.equal((await app.req('/api/fallback-status?token=test'))[1].total,totalInventory);
   await app.close();app=await start(dir);
   a.equal((await app.req('/api/fallback-status?token=test'))[1].total,totalInventory-openingMBA-1);
 }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('browser tries AI once, retries the same backup request across reload, and starts fresh on next explicit generation',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'index.html'),'utf8').match(/<script>\s*([\s\S]*?)<\/script>/)[1];
 const storage=new Map(), requests=[];let drop=true,exhaust=false;
 const elt=()=>({value:'',textContent:'',hidden:false,classList:{add(){},remove(){}},style:{},scrollIntoView(){},setAttribute(){}});
 function fresh(){
   const e={};const env={URLSearchParams,location:{protocol:'https:',pathname:'/',search:''},navigator:{userAgent:''},crypto:webcrypto,document:{body:elt(),getElementById:k=>e[k]??=elt()},console,AbortController,clearTimeout,setTimeout,sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},fetch:async (url,opts)=>{
      const q=JSON.parse(opts.body);requests.push([url,q]);
      if(url==='/api/generate')return {ok:false,json:async()=>({error:'unavailable'})};
      if(drop)throw Error('lost response');
      if(exhaust)return {ok:false,json:async()=>({error:'FALLBACK_EXHAUSTED'})};
      return {ok:true,json:async()=>({content:'备用标题\n备用正文\n#巴黎商学院'})};
   }};vm.createContext(env);vm.runInContext(source,env);
   vm.runInContext("setMode('opening');selectProgram('EMLF');",env);return {env,e};
 }
 let {env,e}=fresh();
 await vm.runInContext('generateContent()',env);
 a.equal(requests.length,2);a.equal(e['copy-btn'].disabled,true);
 const id=requests[1][1].requestId;a.equal(storage.size,1);
 drop=false;({env,e}=fresh());await vm.runInContext('generateContent()',env);
 a.equal(requests.length,3);a.equal(requests[2][0],'/api/fallback');a.equal(requests[2][1].requestId,id);
 a.equal(storage.size,0);a.equal(e['copy-btn'].disabled,false);
 exhaust=true;await vm.runInContext('generateContent()',env);
 a.equal(requests.length,5);a.notEqual(requests[4][1].requestId,id);
 a.match(e['content-container'].textContent,/备用文案已用完/);a.equal(e['copy-btn'].disabled,true);a.equal(storage.size,0);
});
test('Postgres SQL locks and saved snapshots work in a clean isolated database',{skip:!process.env.PSB_TEST_PGLITE},async()=>{
 const {PGlite}=require(process.env.PSB_TEST_PGLITE);
 const sql=new PGlite();
 let tail=Promise.resolve();
 const pool={on(){},connect:async()=>{let release;const old=tail;tail=new Promise(r=>{release=r});await old;return {query:(...v)=>sql.query(...v),release};},query:(...v)=>sql.query(...v),end:()=>sql.close()};
 const store=await createPostgres('',pool);
 try{
   a.equal(Object.values(await store.inventory()).reduce((s,n)=>s+n,0),totalInventory);
   const q=input('DBA','graduation');
   const x=await store.allocate(q),y=await store.allocate(q);
   a.ok(inv.some(r=>r.id===x.id&&r.content===x.content));
   a.equal(y.replay,true);a.equal(x.id,y.id);a.equal(x.content,y.content);
   a.equal((await store.allocate({...q,program:'EMEM'})).error,'REQUEST_SELECTION_MISMATCH');
   a.equal((await store.inventory())['graduation:DBA'],graduatingDBA-1);
 }finally{await store.close();}
});
