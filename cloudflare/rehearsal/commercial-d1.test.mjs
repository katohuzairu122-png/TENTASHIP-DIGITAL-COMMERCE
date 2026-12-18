import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {merchantWorkspace,withdrawCatalogue,revokeMerchantSession} from './commercial-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0');
const token='a'.repeat(43), outsider='b'.repeat(43), staff='c'.repeat(43);
async function hash(value){return Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))).toString('hex');}
test('original domain tables: session, tenancy, real publication mutation and rollback',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'commerce-integration'}});
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  const migrations=JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'}));
  for(const m of migrations)await db.batch(m.statements.map(s=>db.prepare(s)));
  const u=id(1),other=id(2),staffId=id(3),b=id(4),foreign=id(5),k=id(6),k2=id(7),branch=id(8),entry=id(9),item=id(10);
  const exp=Math.floor(Date.now()/1000)+3600;
  await db.batch([
    ...[[u,'owner@example.invalid'],[other,'other@example.invalid'],[staffId,'staff@example.invalid']].map(([i,email])=>db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(i,email,'synthetic',1)),
    db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Merchant',1),
    db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(foreign,'Other',1),
    db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(branch,b,'Branch','UTC'),
    db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,u),
    db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(foreign,other),
    db.prepare("INSERT INTO memberships VALUES (?,?,'staff',?)").bind(b,staffId,branch),
    ...await Promise.all([[token,u],[outsider,other],[staff,staffId]].map(async ([tok,uid])=>db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(await hash(tok),uid,exp))),
    db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(k,b,'Published'),
    db.prepare("INSERT INTO catalogues(id,business_id,name,industry) VALUES (?,?,?,'general')").bind(k2,foreign,'Foreign'),
    db.prepare('INSERT INTO catalogue_versions VALUES (?,?,1,?,1,?)').bind(b,k,'{}',u),
    db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(entry,b,k),
    db.prepare("INSERT INTO inventory_items VALUES (?,?,?,?,?,?)").bind(item,b,k,entry,'','{}'),
    db.prepare('INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand) VALUES (?,?,?,?)').bind(b,branch,item,1)
  ]);
  const view=await merchantWorkspace(db,token,b);
  assert.equal(view.business[0].id,b);
  assert.equal(view.catalogues.length,1);
  assert.equal(view.products[0].id,entry);
  assert.equal(view.stock[0].on_hand,1);
  assert.deepEqual(view.orders,[]);
  await assert.rejects(merchantWorkspace(db,outsider,b),/not_found/);
  await assert.rejects(merchantWorkspace(db,staff,b),/not_found/);
  await assert.rejects(withdrawCatalogue(db,token,foreign,k2,1),/not_found_or_stale/);
  await assert.rejects(withdrawCatalogue(db,token,b,k,2),/not_found_or_stale/);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM identity_audit').first('n'),0);
  // Force a write failure after the audit insert, proving rollback of both.
  await db.prepare("CREATE TRIGGER test_block_withdraw BEFORE UPDATE ON catalogues BEGIN SELECT RAISE(ABORT,'synthetic failure'); END").run();
  await assert.rejects(withdrawCatalogue(db,token,b,k,1));
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM identity_audit').first('n'),0);
  await db.prepare('DROP TRIGGER test_block_withdraw').run();
  const results=await Promise.allSettled([withdrawCatalogue(db,token,b,k,1),withdrawCatalogue(db,token,b,k,1)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='fulfilled').value.status,'draft');
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM identity_audit').first('n'),1);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM catalogue_versions').first('n'),1);
  await revokeMerchantSession(db,token);
  await assert.rejects(merchantWorkspace(db,token,b),/not_found/);
  await db.prepare("INSERT INTO system_metadata VALUES ('restore_quarantine','offline_only')").run();
  await assert.rejects(merchantWorkspace(db,outsider,foreign),/not_found/);
});
