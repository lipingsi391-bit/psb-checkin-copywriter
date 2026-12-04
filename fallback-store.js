'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomInt, createHash } = require('node:crypto');

const entries = require('./fallback-library.json');
const groups = new Map();
const entryIds = new Set();
for (const row of entries) {
  const key = row.mode + ':' + row.program;
  if (!/^(EMEM|EMLF|EMAP|EMIF|DBA|MBA)-[OG]\d{2}$/.test(row.id) || entryIds.has(row.id) || !row.content || typeof row.content !== 'string') throw Error('Invalid fallback inventory');
  entryIds.add(row.id);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(Object.freeze(row));
}

const result = (row, replay, remaining) => ({
  status: 200, id: row.entry_id ?? row.id, content: row.content, source: 'fallback', replay, remaining,
});
const exhausted = () => ({status:409, error:'FALLBACK_EXHAUSTED'});
const mismatch = () => ({status:409, error:'REQUEST_SELECTION_MISMATCH'});
const match = (row, q) => row.mode === q.mode && row.program === q.program;
const forGroup = q => groups.get(q.mode + ':' + q.program) ?? [];
const eligible = (q, used) => {
  const ids = new Set(used.map(r=>r.entry_id));
  return forGroup(q).filter(row=>!ids.has(row.id));
};
const groupCounts = used => {
  const ids = new Set(used.map(r=>r.entry_id));
  return Object.fromEntries([...groups].map(([k, a])=>[k,a.filter(x=>!ids.has(x.id)).length]));
};
const ddl = t => 'CREATE TABLE IF NOT EXISTS '+t+' (entry_id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, mode TEXT NOT NULL, program TEXT NOT NULL, content TEXT NOT NULL, allocated_at TEXT NOT NULL)';
function preview(q) {
  const a = forGroup(q);
  if (!a.length) return exhausted();
  const i = createHash('sha256').update(q.requestId).digest().readUInt32BE(0) % a.length;
  return {...result(a[i],false,a.length),testMode:true};
}
function createSQLite(dataDir) {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(dataDir,{recursive:true});
  const db = new DatabaseSync(path.join(dataDir,'fallback-allocations.sqlite'));
  const table = 'fallback_allocations';
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
  db.exec(ddl(table));
  const req = db.prepare('SELECT * FROM '+table+' WHERE request_id=?');
  const used = db.prepare('SELECT entry_id FROM '+table+' WHERE mode=? AND program=?');
  const all = db.prepare('SELECT entry_id FROM '+table);
  const insert = db.prepare('INSERT INTO '+table+' VALUES (?,?,?,?,?,?)');
  return {
    allocate(q) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const prev = req.get(q.requestId);
        if (prev && !match(prev,q)) { db.exec('COMMIT'); return mismatch(); }
        const a = eligible(q,used.all(q.mode,q.program));
        let answer;
        if (prev) answer = result(prev,true,a.length);
        else if (!a.length) answer = exhausted();
        else {
          const row = a[randomInt(a.length)];
          insert.run(row.id,q.requestId,q.mode,q.program,row.content,new Date().toISOString());
          answer = result(row,false,a.length-1);
        }
        db.exec('COMMIT');
        return answer;
      } catch(e) {db.exec('ROLLBACK');throw e;}
    },
    inventory:()=>groupCounts(all.all()),
    close:()=>db.close(),
  };
}
async function createPostgres(url, poolOverride) {
  const pool = poolOverride ?? new (require('pg').Pool)({connectionString:url,max:4,connectionTimeoutMillis:6500,statement_timeout:8000});
  pool.on?.('error',()=>console.error('PSB fallback database connection interrupted.'));
  const t='psb_fallback.allocations';
  async function tx(fn) {
    const c=await pool.connect();
    try {await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}
    catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
    finally{c.release();}
  }
  try {
    await tx(async c=>{
      await c.query('SELECT pg_advisory_xact_lock(821117045)');
      await c.query('CREATE SCHEMA IF NOT EXISTS psb_fallback');
      await c.query(ddl(t));
    });
  } catch(e){await pool.end();throw e;}
  return {
    allocate(q) {
      return tx(async c=>{
        // Acquire request then group locks in that order for every transaction.
        await c.query('SELECT pg_advisory_xact_lock(821117046, hashtext($1))',[q.requestId]);
        await c.query('SELECT pg_advisory_xact_lock(821117047, hashtext($1))',[q.mode+':'+q.program]);
        const {rows:[prev]}=await c.query('SELECT * FROM '+t+' WHERE request_id=$1',[q.requestId]);
        if (prev&&!match(prev,q))return mismatch();
        const used=await c.query('SELECT entry_id FROM '+t+' WHERE mode=$1 AND program=$2',[q.mode,q.program]);
        const a=eligible(q,used.rows);
        if (prev)return result(prev,true,a.length);
        if (!a.length)return exhausted();
        const row=a[randomInt(a.length)];
        await c.query('INSERT INTO '+t+' VALUES ($1,$2,$3,$4,$5,$6)',[row.id,q.requestId,q.mode,q.program,row.content,new Date().toISOString()]);
        return result(row,false,a.length-1);
      });
    },
    inventory:async()=>groupCounts((await pool.query('SELECT entry_id FROM '+t)).rows),
    close:()=>pool.end(),
  };
}
module.exports={createPostgres,createSQLite,preview,emptyInventory:()=>groupCounts([])};
