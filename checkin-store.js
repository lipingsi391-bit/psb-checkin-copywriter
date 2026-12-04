'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ddl = table => 'CREATE TABLE IF NOT EXISTS ' + table + ' (browser_id TEXT NOT NULL, content_hash TEXT NOT NULL, mode TEXT NOT NULL, program TEXT NOT NULL, campaign TEXT NOT NULL, date_key TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(browser_id, content_hash))';
const summary = table => 'SELECT COUNT(*) AS total, COUNT(DISTINCT browser_id) AS participants FROM ' + table;
const columns = {byDate: 'date_key', byMode: 'mode', byProgram: 'program', byCampaign: 'campaign'};
const values = e => [e.browserId,e.contentHash,e.mode,e.program,e.campaign,e.dateKey,e.createdAt];
const detailed = (column,table) => 'SELECT '+column+' AS key, COUNT(*) AS total FROM '+table+' GROUP BY '+column;
const toCounts = rows => Object.fromEntries(rows.map(row=>[row.key,Number(row.total)]));
const aggregate = row => ({total:Number(row.total),participants:Number(row.participants)});
function createSQLite(dataDir) {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(dataDir,{recursive:true});
  const db = new DatabaseSync(path.join(dataDir,'checkin-dedup.sqlite'));
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
  const table = 'copy_events';
  db.exec(ddl(table));
  const insert = db.prepare('INSERT INTO '+table+' VALUES (?,?,?,?,?,?,?) ON CONFLICT(browser_id,content_hash) DO NOTHING');
  const counts = db.prepare(summary(table));
  const groups = Object.entries(columns).map(([k,c])=>[k,db.prepare(detailed(c,table))]);
  return { record: e=>insert.run(...values(e)).changes===1, totals:()=>aggregate(counts.get()), breakdown:()=>Object.fromEntries(groups.map(([k,q])=>[k,toCounts(q.all())])), close:()=>db.close() };
}
async function createPostgres(url) {
  const { Pool } = require('pg');
  const pool = new Pool({connectionString:url,max:4,connectionTimeoutMillis:6500,statement_timeout:8000});
  pool.on('error',()=>console.error('PSB statistics database connection interrupted.'));
  const table='psb_copy_stats.copy_events';
  try {
    const c=await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock(821117044)');
      await c.query('CREATE SCHEMA IF NOT EXISTS psb_copy_stats');
      await c.query(ddl(table));
      await c.query('COMMIT');
    } catch (error) { await c.query('ROLLBACK').catch(()=>{}); throw error; }
    finally { c.release(); }
  } catch(error){await pool.end();throw error;}
  return {
    record:async e=>(await pool.query('INSERT INTO '+table+' VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(browser_id,content_hash) DO NOTHING',values(e))).rowCount===1,
    totals:async()=>aggregate((await pool.query(summary(table))).rows[0]),
    breakdown:async()=>Object.fromEntries(await Promise.all(Object.entries(columns).map(async ([k,c])=>[k,toCounts((await pool.query(detailed(c,table))).rows)]))),
    close:()=>pool.end()
  };
}
module.exports = {createSQLite,createPostgres};
