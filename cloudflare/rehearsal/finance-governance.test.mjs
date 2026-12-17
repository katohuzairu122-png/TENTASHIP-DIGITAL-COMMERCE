import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {declareFinance,changePlatformControls,changeExistingLicenceLocal} from './finance-governance-d1.mjs';
import {offerQuote} from './quote-offer-d1.mjs';
import {acceptQuote} from './commerce-lifecycle-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=s=>createHash('sha256').update(s).digest('hex');
test('D1 finance, licence and platform controls, original quote offer',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'finance-governance'}});
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
  const [u,b,k,branch,o,q,op,reader,e]=Array.from({length:9},(_,i)=>id(i+1));
  const now=Math.floor(Date.now()/1000),token='a'.repeat(43),admin='tcdc_admin_'+'b'.repeat(43),auditor='tcdc_admin_'+'c'.repeat(43),secret='d'.repeat(64);
  await db.batch([
    db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'owner@example.invalid','synthetic',now),
    db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Merchant',now),
    db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,u),
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(token),u,now+3600),
    db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(branch,b,'Branch','UTC'),
    db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(k,b,'Catalogue'),
    db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(e,b,k),
    db.prepare("INSERT INTO catalogue_versions VALUES (?,?,1,'{}',?,?)").bind(b,k,now,u),
    db.prepare("INSERT INTO request_modes VALUES (?,?,'quote',1)").bind(b,k),
    db.prepare("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) VALUES (?,?,?,?,'store',?,1,?,?,?,'store','fulfilled',?,?)").bind(o,b,k,branch,k,sha(o),sha(o+'payload'),JSON.stringify({totals:[{currency:'USD',amount_minor:100,minor_unit_digits:2}]}),now,now),
    db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at) VALUES (?,?,?,?,'quote','store',?,1,?,?,?,'submitted',?,?)").bind(q,b,k,branch,k,sha(secret),sha(q),JSON.stringify({entry_id:e,quantity:1}),now,now),
    db.prepare("INSERT INTO commercial_licences VALUES (?,'growth',1,'active',?,?,1,'shared')").bind(b,now-10,now+86400),
    db.prepare("INSERT INTO platform_credentials VALUES (?,'Synthetic operator','operator',?,?,NULL,?)").bind(op,sha(admin),now+3600,now),
    db.prepare("INSERT INTO platform_credentials VALUES (?,'Synthetic auditor','auditor',?,?,NULL,?)").bind(reader,sha(auditor),now+3600,now)
  ]);
  const receipts=await Promise.allSettled(['1','2'].map(key=>declareFinance(db,token,b,o,'offline_receipt',100,'USD',key.repeat(64))));
  assert.equal(receipts.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(receipts.map(r=>r.reason?.message)));
  const winner=receipts.findIndex(r=>r.status==='fulfilled'),key=String(winner+1).repeat(64);
  assert.equal((await declareFinance(db,token,b,o,'offline_receipt',100,'USD',key)).declared_received_minor,100);
  await assert.rejects(declareFinance(db,token,b,o,'offline_receipt',99,'USD',key),/idempotency_conflict/);
  await assert.rejects(declareFinance(db,token,b,o,'offline_refund',101,'USD','3'.repeat(64)));
  assert.equal((await declareFinance(db,token,b,o,'offline_refund',60,'USD','4'.repeat(64))).declared_refunded_minor,60);
  await assert.rejects(declareFinance(db,token,b,o,'offline_refund',41,'USD','5'.repeat(64)));
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM order_finance_events').first('n'),2);
  const offer={amount_minor:100,currency:'USD',terms:'Synthetic terms',expires_at:now+1800};
  assert.equal((await offerQuote(db,token,b,q,1,offer)).state,'offered');
  assert.equal((await acceptQuote(db,q,secret,2)).state,'accepted');
  assert.equal((await changeExistingLicenceLocal(db,b,'suspend',1,'local_os','Synthetic')).status,'suspended');
  assert.equal((await changeExistingLicenceLocal(db,b,'resume',2,'local_os','Synthetic')).status,'active');
  await assert.rejects(changeExistingLicenceLocal(db,b,'terminate',2,'local_os','Stale'),/licence_unavailable/);
  await assert.rejects(changePlatformControls(db,auditor,0,true,true,'Synthetic'),/platform_forbidden/);
  assert.equal((await changePlatformControls(db,admin,0,true,false,'Synthetic')).revision,1);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM platform_events').first('n'),1);
  await db.prepare("INSERT INTO system_metadata VALUES ('institutional_authority_mode','named_mfa_v1')").run();
  await assert.rejects(changePlatformControls(db,admin,1,false,false,'Synthetic'),/platform_forbidden/);
  await assert.rejects(changeExistingLicenceLocal(db,b,'terminate',3,'local_os','Synthetic'),/licence_unavailable/);
});
