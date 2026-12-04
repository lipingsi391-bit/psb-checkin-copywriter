'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {spawn}=require('node:child_process'), {once}=require('node:events'), net=require('node:net');
const {randomUUID,webcrypto}=require('node:crypto'), vm=require('node:vm');
const {test}=require('node:test');
const out=fs.mkdtempSync(path.join(os.tmpdir(),'psb-stats-test-'));
const base={browserId:randomUUID(),contentHash:'a'.repeat(64),mode:'opening',program:'EMEM',campaign:'open'};
async function start(env={}){
 const sock=net.createServer().listen(0,'127.0.0.1');await once(sock,'listening');
 const port=sock.address().port;await new Promise(r=>sock.close(r));
 const p=spawn(process.execPath,[path.join(__dirname,'server.js')],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),DATA_DIR:out,STATS_TOKEN:'test-token',RENDER:'false',NODE_ENV:'development',PSB_STATS_DATABASE_URL:'',...env},stdio:['ignore','pipe','inherit']});
 await Promise.race([once(p.stdout,'data'),once(p,'exit').then(([c])=>{throw Error('server exited '+c)})]);
 const call=async (url,body)=>{const res=await fetch('http://127.0.0.1:'+port+url,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return [res.status,await res.json()];};
 return {call,async close(){p.kill();await once(p,'exit');}};
}
test('HTTP: duplicates concurrent and after restart, different drafts and browsers, preview',async()=>{
 let app=await start();
 try{
  let req=app.call;assert.equal((await req('/api/stats'))[1].total,0);
  assert.equal((await req('/api/copy-event',{mode:'opening'}))[0],400);
  assert.equal((await req('/api/copy-event',{...base,program:'constructor'}))[0],400);
  const a=await Promise.all(Array.from({length:12},()=>req('/api/copy-event',base)));
  assert.equal(a.filter(x=>x[1].counted).length,1);
  assert.equal((await req('/api/copy-event',{...base,campaign:'changed'}))[1].counted,false);
  assert.equal((await req('/api/copy-event',{...base,contentHash:'b'.repeat(64)}))[1].participants,1);
  assert.equal((await req('/api/copy-event',{...base,browserId:randomUUID()}))[1].participants,2);
  assert.equal((await req('/api/copy-stats'))[0],401);
  const [_,v]=await req('/api/copy-stats?token=test-token');assert.equal(v.total,3);assert.equal(v.participants,2);assert.equal(v.byProgram.EMEM,3);assert.equal(v.byCampaign.open,3);
 } finally{await app.close();}
 app=await start();
 try{assert.equal((await app.call('/api/copy-event',base))[1].counted,false);assert.equal((await app.call('/api/stats'))[1].total,3);}
 finally{await app.close();}
 app=await start({NODE_ENV:'staging'});
 try{assert.deepEqual((await app.call('/api/copy-event',base))[1],{total:0,participants:0,counted:false,testMode:true});assert.equal((await app.call('/api/stats'))[1].total,0);}
 finally{await app.close();}
 app=await start({RENDER:'true'});
 try{assert.equal((await app.call('/api/stats'))[0],503);assert.equal((await app.call('/api/copy-event',base))[0],503);}
 finally{await app.close();fs.rmSync(out,{recursive:true,force:true});}
});
test('client: fingerprint normalization and offline retry sends only one event and no text',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'stats-client.js'),'utf8');
 const m=new Map(), received=[];
 let offline=true;
 function run(){
   const elems=Object.fromEntries(['checkin-total','checkin-participants','checkin-status'].map(id=>[id,{textContent:''}]));
   const env={window:{addEventListener(){}},document:{getElementById:k=>elems[k],addEventListener(){}},location:{protocol:'https:',search:'?campaign=event'},crypto:{subtle:webcrypto.subtle,getRandomValues:webcrypto.getRandomValues.bind(webcrypto)},TextEncoder,URLSearchParams,AbortController,setTimeout,clearTimeout,setInterval(){},localStorage:{get length(){return m.size},key:i=>[...m.keys()][i],getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)},fetch:async(url,opt)=>{if(offline)throw Error('offline');if(opt?.body)received.push(JSON.parse(opt.body));return {ok:true,json:async()=>({total:1,participants:1})};}};
   vm.runInNewContext(source,env);return env;
 }
 let env=run();
 await env.window.psbStats.recordCopy('Ａ \n 测试','opening','EMEM');
 await env.window.psbStats.recordCopy('A 测试','opening','EMEM');
 assert.equal([...m.keys()].filter(k=>k.startsWith('psb:pending-copy')).length,1);
 offline=false;env=run();await new Promise(r=>setTimeout(r,25));
 assert.equal(received.length,1);
 assert.match(received[0].contentHash,/^[a-f0-9]{64}$/);
 assert.equal(Object.keys(received[0]).sort().join(','),'browserId,campaign,contentHash,mode,program');
 assert.equal(received[0].browserId,m.get('psb:browser-id:v1'));
 assert.equal(m.size,1);
});
