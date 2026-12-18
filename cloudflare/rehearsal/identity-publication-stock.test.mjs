import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {registerMerchant,loginMerchant,createLegacyBusiness} from './identity-d1.mjs';
import {publishDraft,reserveStock} from './catalogue-stock-d1.mjs';
import {merchantWorkspace,revokeMerchantSession} from './commercial-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0');
test('D1 identity, draft publication and concurrent stock holds on original schema',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'domain-commands'}});
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
  const password='synthetic-test-passphrase';
  const u=await registerMerchant(db,'OWNER@example.invalid',password,'fixture');
  assert.equal(u.email,'owner@example.invalid');
  await assert.rejects(registerMerchant(db,u.email,password,'fixture'),/account_unavailable/);
  const stored=await db.prepare('SELECT password_hash FROM users WHERE id=?').bind(u.id).first('password_hash');
  assert.match(stored,/^[a-f0-9]{32}:[a-f0-9]{64}$/);
  assert.equal(execFileSync('python',['-c','from tcdc.identity import password_matches; import sys; print(password_matches(sys.argv[1],sys.argv[2]))',password,stored],{encoding:'utf8'}).trim(),'True');
  await assert.rejects(loginMerchant(db,u.email,'wrong-test-password','fixture'),/invalid_credentials/);
  const {access_token:token}=await loginMerchant(db,u.email,password,'fixture');
  const business=await createLegacyBusiness(db,token,'Synthetic merchant'),b=business.id;
  const k=id(100),branch=id(101),entry=id(102),item=id(103);
  await db.batch([
    db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(branch,b,'Branch','UTC'),
    db.prepare("INSERT INTO catalogues(id,business_id,name,industry) VALUES (?,?,?,'general')").bind(k,b,'Catalogue'),
    db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(entry,b,k),
    db.prepare('INSERT INTO product_details VALUES (?,?,?,?)').bind(b,k,entry,'{"description":"Synthetic"}'),
    db.prepare('INSERT INTO inventory_items VALUES (?,?,?,?,?,?)').bind(item,b,k,entry,'','{}'),
    db.prepare('INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand) VALUES (?,?,?,?)').bind(b,branch,item,1)
  ]);
  await db.prepare('UPDATE licence_policy SET strict=1 WHERE id=1').run();
  await assert.rejects(publishDraft(db,token,b,k,1),/publication_unavailable/);
  await db.prepare('UPDATE licence_policy SET strict=0 WHERE id=1').run();
  const pubs=await Promise.allSettled([publishDraft(db,token,b,k,1),publishDraft(db,token,b,k,1)]);
  assert.equal(pubs.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(pubs.map(x=>x.reason?.message)));
  const snap=JSON.parse(await db.prepare('SELECT snapshot FROM catalogue_versions WHERE business_id=? AND catalogue_id=?').bind(b,k).first('snapshot'));
  assert.equal(snap.entries[0].details.description,'Synthetic');
  assert.equal(snap.entries[0].category_id,null);
  assert.equal(snap.entries[0].id,entry);
  assert.deepEqual(snap.groups,[]);
  const holds=await Promise.allSettled(Array.from({length:12},(_,i)=>reserveStock(db,token,b,branch,item,'hold-'+i,1,900)));
  assert.equal(holds.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(holds.map(x=>x.reason?.message)));
  const hold=holds.find(x=>x.status==='fulfilled').value;
  assert.equal((await reserveStock(db,token,b,branch,item,hold.request_key,1,900)).id,hold.id);
  await assert.rejects(reserveStock(db,token,b,branch,item,hold.request_key,2,900),/idempotency_conflict/);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM inventory_events').first('n'),1);
  assert.equal(await db.prepare('SELECT revision FROM inventory_stock WHERE item_id=?').bind(item).first('revision'),2);
  assert.equal((await merchantWorkspace(db,token,b)).business[0].id,b);
  await revokeMerchantSession(db,token);
  await assert.rejects(reserveStock(db,token,b,branch,item,hold.request_key,1,900),/reservation_unavailable/);
  await assert.rejects(createLegacyBusiness(db,token,'Forbidden'),/authentication_or_onboarding_required/);
});
