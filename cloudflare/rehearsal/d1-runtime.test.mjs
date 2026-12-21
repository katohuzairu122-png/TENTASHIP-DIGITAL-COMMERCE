import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {SCHEMA,claim} from './atomic-commerce.mjs';

const id=n=>n.toString(16).padStart(32,'0');
function runtime(persist) {
  return new Miniflare({
    modules:true, script:'export default {fetch(){return new Response("disabled",{status:404})}}',
    compatibilityDate:'2025-04-01', host:'127.0.0.1', port:0,
    d1Databases:{DB:'tcdc-synthetic'}, d1Persist:persist
  });
}
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'tcdc-d1-'));
  let mf=runtime(dir);
  t.after(async()=>{try{await mf.dispose();}finally{await rm(dir,{recursive:true,force:true});}});
  return {db:()=>mf.getD1Database('DB'),restart:async()=>{await mf.dispose();mf=runtime(dir);return mf.getD1Database('DB');}};
}
async function batch(db,statements) {
  const results=await db.batch(statements);
  assert.ok(results.every(r=>r.success===true));
  return results;
}
test('D1 runtime: atomic contention, replay, tenant isolation, rollback and restart',async t=>{
  const f=await fixture(t); let db=await f.db();
  await batch(db,SCHEMA.map(s=>db.prepare(s)));
  await db.prepare('INSERT INTO probe_capacity VALUES (?,?,?)').bind(id(1),id(2),1).run();
  const command={tenant:id(1),resource:id(2),request:id(3),fingerprint:id(4),quantity:1};
  const commands=Array.from({length:16},(_,i)=>({...command,request:id(i+10)}));
  const results=await Promise.all(commands.map(c=>claim(db,c)));
  assert.equal(results.filter(r=>r.status==='accepted').length,1);
  assert.equal(results.filter(r=>r.status==='unavailable').length,15);
  const winner=commands[results.findIndex(r=>r.status==='accepted')];
  assert.equal((await claim(db,winner)).status,'accepted');
  assert.equal((await claim(db,{...winner,fingerprint:id(99)})).status,'idempotency_conflict');
  assert.equal((await claim(db,{...winner,tenant:id(98)})).status,'unavailable');
  await db.prepare('INSERT INTO probe_capacity VALUES (?,?,?)').bind(id(1),id(5),1).run();
  await assert.rejects(db.batch([
    db.prepare('INSERT INTO probe_claim VALUES (?,?,?,?,?)').bind(id(1),id(6),id(5),id(7),1),
    db.prepare('INSERT INTO probe_capacity VALUES (?,?,?)').bind(id(1),id(5),-1)
  ]));
  assert.equal(await db.prepare('SELECT remaining FROM probe_capacity WHERE resource=?').bind(id(5)).first('remaining'),1);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM probe_claim').first('n'),1);
  db=await f.restart();
  assert.equal(await db.prepare('SELECT remaining FROM probe_capacity WHERE resource=?').bind(id(2)).first('remaining'),0);
  assert.equal((await claim(db,winner)).status,'accepted');
});
test('D1 runtime: 34 verified sequential migrations, manifest, foreign keys and restart',async t=>{
  const f=await fixture(t); let db=await f.db();
  const migrations=JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'}));
  assert.equal(migrations.length,34);
  await db.prepare('CREATE TABLE schema_migrations(version TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)').run();
  async function apply(){
    const applied=await db.prepare('SELECT version,sha256 FROM schema_migrations').all();
    const known=new Map(applied.results.map(r=>[r.version,r.sha256]));
    assert.ok([...known.keys()].every(k=>migrations.some(m=>m.name===k)));
    let count=0;
    for(const m of migrations){
      if(known.has(m.name)){assert.equal(known.get(m.name),m.digest);continue;}
      try{
        await batch(db,[...m.statements.map(s=>db.prepare(s)),db.prepare('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)').bind(m.name,m.digest)]);
      }catch(e){throw new Error('Migration failed: '+m.name,{cause:e});}
      count++;
    }
    return count;
  }
  assert.equal(await apply(),34);
  assert.equal(await apply(),0);
  assert.equal(await db.prepare("SELECT value FROM system_metadata WHERE key='product'").first('value'),'TCDC');
  assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
  await assert.rejects(db.prepare("INSERT INTO delivery_zone_revisions VALUES ('missing',1,'[]','missing',0)").run());
  db=await f.restart();
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').first('n'),34);
  assert.equal(await apply(),0);
});
