import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {transitionHold,sweepStandalone,advanceLegacyOrder,advanceRequest,acceptQuote} from './commerce-lifecycle-d1.mjs';
import {reserveStock} from './catalogue-stock-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0');
const sha=s=>createHash('sha256').update(s).digest('hex');
test('D1 original schema: hold lifecycle, legacy orders, booking collision and guest quote acceptance',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'lifecycle-commands'}});
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
  const [u,b,k,branch,entry,item,resource,o,q1,q2,q3,expired]=Array.from({length:12},(_,i)=>id(i+1));
  const token='a'.repeat(43),secret='b'.repeat(64),ts=Math.floor(Date.now()/1000);
  const request=(r,kind,state,hash,offer)=>db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at,resource_id,starts_at,ends_at,offer) VALUES (?,?,?,?,?,'store',?,1,?,?,'{}',?,?,?,?,?,?,?)").bind(r,b,k,branch,kind,k,hash,sha(r),state,ts,ts,kind==='quote'?null:resource,kind==='quote'?null:ts+3600,kind==='quote'?null:ts+7200,offer);
  await db.batch([
    db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'owner@example.invalid','synthetic',ts),
    db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Merchant',ts),
    db.prepare('INSERT INTO memberships VALUES (?,?,?,NULL)').bind(b,u,'owner'),
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(token),u,ts+3600),
    db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(branch,b,'Branch','UTC'),
    db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(k,b,'Catalogue'),
    db.prepare("INSERT INTO catalogue_versions VALUES (?,?,1,'{}',?,?)").bind(b,k,ts,u),
    db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(entry,b,k),
    db.prepare('INSERT INTO inventory_items VALUES (?,?,?,?,?,?)').bind(item,b,k,entry,'','{}'),
    db.prepare('INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand) VALUES (?,?,?,2)').bind(b,branch,item),
    db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'table','Table')").bind(resource,b,k,branch),
    db.prepare("INSERT INTO request_modes VALUES (?,?,'table',1)").bind(b,k),
    db.prepare("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) VALUES (?,?,?,?,'store',?,1,?,?,'{}','store','submitted',?,?)").bind(o,b,k,branch,k,sha(o),sha(o+'payload'),ts,ts),
    request(q1,'table','submitted',sha(q1),null),
    request(q2,'table','submitted',sha(q2),null),
    request(q3,'quote','offered',sha(secret),JSON.stringify({amount_minor:100,currency:'USD',terms:'Synthetic',expires_at:ts+1800}))
  ]);
  const h=await reserveStock(db,token,b,branch,item,'consume-one',1);
  const consumed=await transitionHold(db,token,b,branch,item,h.id,'consume',2);
  assert.equal(consumed.on_hand,1);assert.equal(consumed.state,'consumed');
  await assert.rejects(transitionHold(db,token,b,branch,item,h.id,'consume',3),/hold_unavailable/);
  const h2=await reserveStock(db,token,b,branch,item,'release-one',1);
  await db.prepare("CREATE TRIGGER lifecycle_fail BEFORE UPDATE ON inventory_reservations BEGIN SELECT RAISE(ABORT,'synthetic rollback'); END").run();
  await assert.rejects(transitionHold(db,token,b,branch,item,h2.id,'release',4));
  assert.equal(await db.prepare('SELECT state FROM inventory_reservations WHERE id=?').bind(h2.id).first('state'),'held');
  assert.equal(await db.prepare('SELECT revision FROM inventory_stock WHERE item_id=?').bind(item).first('revision'),4);
  await db.prepare('DROP TRIGGER lifecycle_fail').run();
  assert.equal((await transitionHold(db,token,b,branch,item,h2.id,'release',4)).state,'released');
  await db.prepare("INSERT INTO inventory_reservations VALUES (?,?,?,?,?,1,'held',?,?)").bind(expired,b,branch,item,'expired',ts-100,ts-1).run();
  assert.equal((await sweepStandalone(db,token,b,branch,item,5)).expired,1);
  assert.equal(await db.prepare('SELECT state FROM inventory_reservations WHERE id=?').bind(expired).first('state'),'expired');
  assert.equal((await advanceLegacyOrder(db,token,b,o,'rejected',1)).state,'rejected');
  await assert.rejects(advanceLegacyOrder(db,token,b,o,'cancelled',1),/order_unavailable/);
  const booked=await Promise.allSettled([advanceRequest(db,token,b,q1,'confirm',1),advanceRequest(db,token,b,q2,'confirm',1)]);
  assert.equal(booked.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(booked.map(x=>x.reason?.message)));
  const winner=booked.find(x=>x.status==='fulfilled').value.id;
  const loser=winner===q1?q2:q1;
  await advanceRequest(db,token,b,winner,'cancel',2);
  assert.equal((await advanceRequest(db,token,b,loser,'confirm',1)).state,'confirmed');
  await assert.rejects(acceptQuote(db,q3,'c'.repeat(64),1),/quote_unavailable/);
  assert.equal((await acceptQuote(db,q3,secret,1)).state,'accepted');
  await assert.rejects(acceptQuote(db,q3,secret,1),/quote_unavailable/);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM commerce_order_events').first('n'),1);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM commercial_request_events').first('n'),4);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM inventory_events').first('n'),5);
});
