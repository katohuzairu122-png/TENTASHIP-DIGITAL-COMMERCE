import {compensateAcceptedOrder} from './transaction-integrity-d1.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {acceptTrackedOrder,acceptProductOrder} from './order-allocation-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=s=>createHash('sha256').update(s).digest('hex');
test('D1 allocation on original schema: multi-line stock receipt and concurrent rejection',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'order-allocation'}});
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
  const [u,b,k,branch,e1,e2,i1,i2,o1,o2]=Array.from({length:10},(_,i)=>id(i+1));
  const ts=Math.floor(Date.now()/1000),token='a'.repeat(43);
  const snap=JSON.stringify({lines:[e1,e2].map(entry_id=>({entry_id,variant_sku:null,options:{},quantity:1})),totals:[{currency:'USD',amount_minor:200,minor_unit_digits:2}]});
  await db.batch([
    db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'owner@example.invalid','synthetic',ts),
    db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Merchant',ts),
    db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,u),
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(token),u,ts+3600),
    db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(branch,b,'Branch','UTC'),
    db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(k,b,'Catalogue'),
    db.prepare("INSERT INTO catalogue_versions VALUES (?,?,1,'{}',?,?)").bind(b,k,ts,u),
    ...[[e1,i1],[e2,i2]].flatMap(([e,i])=>[
      db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(e,b,k),
      db.prepare("INSERT INTO inventory_items VALUES (?,?,?,?,?,'{}')").bind(i,b,k,e,''),
      db.prepare('INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand) VALUES (?,?,?,1)').bind(b,branch,i)
    ]),
    ...[o1,o2].map(o=>db.prepare("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) VALUES (?,?,?,NULL,'store',?,1,?,?,?,'store','submitted',?,?)").bind(o,b,k,k,sha(o),sha(o+'payload'),snap,ts,ts))
  ]);
  await db.prepare("CREATE TRIGGER allocation_test_fail BEFORE INSERT ON order_allocation_receipts BEGIN SELECT RAISE(ABORT,'test rollback'); END").run();
  await assert.rejects(acceptTrackedOrder(db,token,b,o1,branch,1));
  assert.equal(await db.prepare('SELECT SUM(on_hand) AS n FROM inventory_stock').first('n'),2);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM inventory_events').first('n'),0);
  await db.prepare('DROP TRIGGER allocation_test_fail').run();
  const r=await Promise.allSettled([o1,o2].map(o=>acceptTrackedOrder(db,token,b,o,branch,1)));
  assert.equal(r.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(r.map(x=>x.reason?.message)));
  const winner=r.find(x=>x.status==='fulfilled').value;
  assert.equal(winner.state,'accepted');
  assert.equal(await db.prepare('SELECT SUM(on_hand) AS n FROM inventory_stock').first('n'),0);
  const receipt=JSON.parse(await db.prepare('SELECT allocations FROM order_allocation_receipts WHERE order_id=?').bind(winner.id).first('allocations'));
  assert.equal(receipt.length,2);
  assert.deepEqual(receipt.map(x=>x.item_id).sort(),[i1,i2].sort());
  for(const line of receipt){assert.equal(line.quantity,1);assert.equal(await db.prepare('SELECT quantity_delta FROM inventory_events WHERE seq=?').bind(line.event_seq).first('quantity_delta'),-1);}
  await assert.rejects(acceptTrackedOrder(db,token,b,winner.id,branch,1),/order_allocation_unavailable/);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM commerce_order_events').first('n'),1);
  const e3=id(20),o3=id(21),q=id(22),o4=id(23),untracked=JSON.stringify({lines:[{entry_id:e3,variant_sku:null,options:{},quantity:2}],totals:[{currency:'USD',amount_minor:200}]}),negotiated=JSON.stringify({...JSON.parse(untracked),quotation:{request_id:q}});
  await db.batch([
    db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Untracked',NULL)").bind(e3,b,k),
    db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at) VALUES (?,?,?,?,'quote','store',?,1,?,?,'{}','completed',?,?)").bind(q,b,k,branch,k,sha(q),sha(q+'payload'),ts,ts),
    ...[[o3,untracked],[o4,negotiated]].map(([o,s])=>db.prepare("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) VALUES (?,?,?,NULL,'store',?,1,?,?,?,'store','submitted',?,?)").bind(o,b,k,k,sha(o),sha(o+'payload'),s,ts,ts))
  ]);
  await assert.rejects(acceptTrackedOrder(db,token,b,o3,branch,1));
  await assert.rejects(acceptProductOrder(db,token,b,o4,branch,1));
  await db.prepare('INSERT INTO reservation_conversions VALUES (?,?,1,?,?,?)').bind(b,q,negotiated,o4,ts).run();
  assert.equal((await acceptProductOrder(db,token,b,o3,branch,1)).state,'accepted');
  assert.equal((await acceptProductOrder(db,token,b,o4,branch,1)).state,'accepted');
  assert.deepEqual(JSON.parse(await db.prepare('SELECT allocations FROM order_allocation_receipts WHERE order_id=?').bind(o4).first('allocations')),[]);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM inventory_events').first('n'),2);
  await db.prepare("CREATE TRIGGER compensation_test_fail BEFORE UPDATE ON commerce_orders WHEN NEW.state='cancelled' BEGIN SELECT RAISE(ABORT,'test rollback'); END").run();
  await assert.rejects(compensateAcceptedOrder(db,token,b,winner.id,{expected_revision:2,reason:'Rollback fixture'}));
  assert.equal(await db.prepare('SELECT SUM(on_hand) n FROM inventory_stock').first('n'),0);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM inventory_events WHERE action='order_cancel'").first('n'),0);
  await db.prepare('DROP TRIGGER compensation_test_fail').run();
  const compensation=await Promise.allSettled([1,2,3,4].map(()=>compensateAcceptedOrder(db,token,b,winner.id,{expected_revision:2,reason:'Unstarted cancellation'})));
  assert.equal(compensation.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(compensation.map(x=>x.reason?.message)));
  assert.equal(await db.prepare('SELECT SUM(on_hand) n FROM inventory_stock').first('n'),2);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM inventory_events WHERE action='order_cancel'").first('n'),2);
  assert.equal(await db.prepare('SELECT state FROM commerce_orders WHERE id=?').bind(winner.id).first('state'),'cancelled');
  const loser=winner.id===o1?o2:o1;
  await acceptTrackedOrder(db,token,b,loser,branch,1);
  await db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) VALUES (?,?,?,?,'reconcile',0,0,NULL,'manual recount',unixepoch())").bind(b,branch,i1,u).run();
  await assert.rejects(compensateAcceptedOrder(db,token,b,loser,{expected_revision:2,reason:'Must not overwrite recount'}),/compensation_unavailable/);
  assert.equal(await db.prepare('SELECT SUM(on_hand) n FROM inventory_stock').first('n'),0);
});
