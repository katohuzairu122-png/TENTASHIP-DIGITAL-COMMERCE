// Offline restore must reject tampered receipts, media and namespaces, never leaving a usable clone (synthetic data only).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {quarantineRestoredDatabase} from './recovery-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=s=>createHash('sha256').update(s).digest('hex');
test('offline restore rejects tampered migration receipts, media digests and namespace claims',async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'tamper'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 const ms=JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'}));
 await db.prepare('CREATE TABLE schema_migrations(version TEXT PRIMARY KEY,sha256 TEXT NOT NULL,applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)').run();
 for(const m of ms)await db.batch([...m.statements.map(s=>db.prepare(s)),db.prepare('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)').bind(m.name,m.digest)]);
 const src=id(900),dst=id(901),[u]=[id(1)],ts=Math.floor(Date.now()/1000);
 await db.batch([
  db.prepare("INSERT INTO system_metadata VALUES ('worker_namespace',?)").bind(src),
  db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'t@example.invalid','synthetic',ts),
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha('s'),u,ts+3600)
 ]);
 const list=ms.map(m=>({name:m.name,digest:m.digest})),args={environment:'test',sourceNamespace:src,destinationNamespace:dst,migrations:list};
 const reject=async(label,a)=>{await assert.rejects(()=>quarantineRestoredDatabase(db,a),/offline_restore_rejected/,label);
  assert.equal(await db.prepare("SELECT value FROM system_metadata WHERE key='restore_quarantine'").first('value'),label.startsWith('pre')?null:'offline_only',label);};
 // Validation failures happen before any state change.
 await reject('pre: production environment',{...args,environment:'production'});
 await reject('pre: same namespace',{...args,destinationNamespace:src});
 await reject('pre: wrong source namespace',{...args,sourceNamespace:id(777)});
 await reject('pre: wrong digest shape',{...args,migrations:list.map((m,i)=>i===3?{...m,digest:'zz'}:m)});
 await reject('pre: out-of-order name',{...args,migrations:[list[1],list[0],...list.slice(2)]});
 await reject('pre: unsupported count',{...args,migrations:list.slice(0,30)});
 // Ledger tampering is rejected after the quarantine marker has committed.
 await reject('caller digest differs from ledger',{...args,migrations:list.map((m,i)=>i===0?{...m,digest:'0'.repeat(64)}:m)});
 await db.prepare('UPDATE schema_migrations SET sha256=? WHERE version=?').bind('f'.repeat(64),ms[10].name).run();
 await reject('post: altered receipt',args);
 await db.prepare('UPDATE schema_migrations SET sha256=? WHERE version=?').bind(ms[10].digest,ms[10].name).run();
 await db.prepare("INSERT INTO schema_migrations(version,sha256) VALUES ('0099_extra.sql',?)").bind('1'.repeat(64)).run();
 await reject('post: extra receipt',args);
 await db.prepare("DELETE FROM schema_migrations WHERE version='0099_extra.sql'").run();
 await db.prepare('DELETE FROM schema_migrations WHERE version=?').bind(ms[2].name).run();
 await reject('post: missing receipt',args);
 await db.prepare('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)').bind(ms[2].name,ms[2].digest).run();
 const [k,e,m]=[id(10),id(11),id(12)],png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMQ0bD5DwACRAF4aig0hQAAAABJRU5ErkJggg==','base64');
 await db.batch([db.prepare("INSERT INTO businesses VALUES (?,?,?)").bind(id(20),'Biz',ts),db.prepare("INSERT INTO catalogues(id,business_id,name,industry) VALUES (?,?,?,'general')").bind(k,id(20),'C'),db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(e,id(20),k),db.prepare('INSERT INTO product_media_objects VALUES (?,?,?,?,?,?,?,?,?)').bind(m,id(20),k,e,Array.from(png),1,1,'0'.repeat(64),ts)]);
 await reject('post: tampered media digest',args);
 // Images are immutable by trigger; the disposable test database drops those triggers to remove the tampered row.
 for(const r of (await db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='product_media_objects'").all()).results)await db.prepare('DROP TRIGGER '+r.name).run();
 await db.prepare('DELETE FROM product_media_objects WHERE id=?').bind(m).run();
 // No rejected attempt invalidated or activated anything, and the marker stays in place.
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM sessions").first('n'),1);
 assert.equal(await db.prepare("SELECT value FROM system_metadata WHERE key='worker_namespace'").first('value'),src);
 const ok=await quarantineRestoredDatabase(db,args);
 assert.equal(ok.status,'verified_offline');assert.equal(ok.activated,false);
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM sessions").first('n'),0);
 assert.equal(await db.prepare("SELECT value FROM system_metadata WHERE key='worker_namespace'").first('value'),dst);
});
