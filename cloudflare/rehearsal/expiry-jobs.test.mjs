import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {createD1Application} from './application-d1.mjs';
import {claimExpiryJob,executeExpiryJob,runExpiryTick} from './expiry-jobs-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=s=>createHash('sha256').update(s).digest('hex');
test('independent application compositions share durable expiry claims and fenced effects',async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'expiry-jobs'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB'),db2=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 const [u,b,k,branch,e,i]=Array.from({length:6},(_,n)=>id(n+1)),ts=Math.floor(Date.now()/1000),token='a'.repeat(43);
 await db.batch([
 db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'owner@example.invalid','synthetic',ts),
 db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Merchant',ts),
 db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,u),
 db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(token),u,ts+3600),
 db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(branch,b,'Branch','UTC'),
 db.prepare("INSERT INTO catalogues(id,business_id,name,industry) VALUES (?,?,?,'general')").bind(k,b,'Catalogue'),
 db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(e,b,k),
 db.prepare("INSERT INTO inventory_items VALUES (?,?,?,?,?,'{}')").bind(i,b,k,e,''),
 db.prepare('INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand) VALUES (?,?,?,30)').bind(b,branch,i),
 ...Array.from({length:30},(_,n)=>db.prepare("INSERT INTO inventory_reservations VALUES (?,?,?,?,?,1,'held',?,?)").bind(id(100+n),b,branch,i,'expired-'+n,ts-100,ts-1))
 ]);
 const apps=[db,db2].map(binding=>createD1Application({db:binding,custody:randomBytes(32),environment:'test',origin:()=> 'fixture'}));
 const path='/api/v1/businesses/'+b+'/branches/'+branch+'/inventory/expiry-jobs';
 const queue=async(limit=10,n=0)=>{const r=await apps[n%2](new Request('http://127.0.0.1'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({limit})}));assert.equal(r.status,202,await r.clone().text());return r.json();};
 const queued=await Promise.all(Array.from({length:16},(_,n)=>queue(10,n)));assert.equal(new Set(queued.map(x=>x.job_id)).size,1);assert.equal(queued.filter(x=>!x.deduplicated).length,1);
 await assert.rejects(claimExpiryJob(db,'production'));
 const claims=await Promise.all([db,db2,db,db2].map(x=>claimExpiryJob(x,'test')));assert.equal(claims.filter(Boolean).length,1);
 const stale=claims.find(Boolean);await db.prepare('UPDATE jobs SET lease_until=unixepoch()-1 WHERE id=?').bind(stale.id).run();
 const replacement=await claimExpiryJob(db2,'test');assert.notEqual(stale.lease_token,replacement.lease_token);
 assert.equal(await executeExpiryJob(db,'test',stale),'lease_lost');
 const outcomes=await Promise.all([db,db2].map(x=>executeExpiryJob(x,'test',replacement)));assert.deepEqual(outcomes.sort(),['completed','lease_lost']);
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM inventory_reservations WHERE state='expired'").first('n'),10);
 // Forced rollback keeps the remaining reservations intact and the job retryable.
 await queue(10);const job=await claimExpiryJob(db,'test');
 await db.prepare("CREATE TRIGGER expiry_test_fail BEFORE UPDATE ON inventory_reservations WHEN NEW.state='expired' BEGIN SELECT RAISE(ABORT,'fixture rollback'); END").run();
 assert.equal(await executeExpiryJob(db,'test',job),'failed');
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM inventory_events WHERE action='expire'").first('n'),10);
 assert.equal(await db.prepare('SELECT state FROM jobs WHERE id=?').bind(job.id).first('state'),'queued');
 await db.prepare('DROP TRIGGER expiry_test_fail').run();
 await db.prepare('UPDATE jobs SET available_at=unixepoch()-1 WHERE id=?').bind(job.id).run();
 assert.equal((await runExpiryTick(db2,'test')).processed,1);
 await queue(10);await Promise.all([db,db2].map(x=>runExpiryTick(x,'test')));
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM inventory_reservations WHERE state='expired'").first('n'),30);
 assert.equal(await db.prepare("SELECT COUNT(DISTINCT reservation_id) n FROM inventory_events WHERE action='expire'").first('n'),30);
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM inventory_events WHERE action='expire'").first('n'),30);
 assert.equal(await db.prepare('SELECT on_hand FROM inventory_stock').first('on_hand'),30);
 // Queued authority is rechecked, not a long-lived bearer grant.
 await queue(1);const revoked=await claimExpiryJob(db,'test');
 await db.prepare('DELETE FROM memberships WHERE business_id=? AND user_id=?').bind(b,u).run();
 assert.equal(await executeExpiryJob(db2,'test',revoked),'failed');
 await db.prepare("INSERT INTO system_metadata VALUES ('restore_quarantine','1')").run();
 assert.equal(await claimExpiryJob(db,'test'),null);
});
