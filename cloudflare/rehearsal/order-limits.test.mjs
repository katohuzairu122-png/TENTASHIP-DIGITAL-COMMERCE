// TCDC-CUSTOMER-ORDER-R02F: open-order cap (migration 0051). Real Worker routes and D1 (Miniflare); synthetic data only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,ids,tok,sha} from './attendance-fixture.mjs';
const id=n=>n.toString(16).padStart(32,'0');
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const est={totals:[{currency:'UGX',amount_minor:3000,minor_unit_digits:0}],lines:[{name:'Coffee',quantity:1,subtotal_minor:3000,currency:'UGX'}]};
let n=9000;const ts=Math.floor(Date.now()/1000);
const ins=(db,state='submitted',b=ids.bizA)=>{const oid=id(++n);return db.prepare("INSERT INTO commerce_orders VALUES (?,?,?,?,'store',?,1,?,?,?,'ctx',?,1,?,?)").bind(oid,b,b===ids.bizA?ids.catA:ids.catB,b===ids.bizA?ids.brA1:ids.brB,b===ids.bizA?ids.catA:ids.catB,sha(oid),sha(oid+'p'),JSON.stringify(est),state,ts,ts);};
const limit=(f,b,token,method='GET',body)=>f.call('/api/v1/businesses/'+b+'/pcom/order-limit',method,body,token).then(J);

test('cap is enforced inside the insert transaction; only open states count; existing orders are untouched',async t=>{
  const f=await makeFixture(t,'olim');
  assert.deepEqual((await limit(f,ids.bizA,tok.ownerA)).body,{open_limit:100,revision:0,customised:false,open_now:0,default_open_limit:100});
  let r=await limit(f,ids.bizA,tok.ownerA,'PUT',{open_limit:3,expected_revision:0});assert.equal(r.status,200);assert.equal(r.body.open_limit,3);assert.equal(r.body.revision,1);
  await f.db.batch([ins(f.db),ins(f.db,'accepted'),ins(f.db,'fulfilled'),ins(f.db,'cancelled')]);      // two open, two closed
  await f.db.batch([ins(f.db,'ready')]);                                                                  // third open: at the cap
  await assert.rejects(()=>f.db.batch([ins(f.db)]),/open_order_limit/);
  // another business is unaffected by A's cap
  await f.db.batch([ins(f.db,'submitted',ids.bizB)]);
  // a whole batch is atomic: the order before the refused one is rolled back too
  const before=(await f.db.prepare("SELECT COUNT(*) n FROM commerce_orders WHERE business_id=?").bind(ids.bizB).first()).n;
  await assert.rejects(()=>f.db.batch([ins(f.db,'submitted',ids.bizB),ins(f.db,'submitted',ids.bizA)]),/open_order_limit/);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM commerce_orders WHERE business_id=?").bind(ids.bizB).first()).n,before);
  // closing an order frees a slot; lowering the cap below current usage never removes orders, only blocks new ones
  await f.db.prepare("UPDATE commerce_orders SET state='fulfilled' WHERE business_id=? AND state='ready'").bind(ids.bizA).run();
  await f.db.batch([ins(f.db)]);
  r=await limit(f,ids.bizA,tok.ownerA,'PUT',{open_limit:1,expected_revision:1});assert.equal(r.body.open_now,3);
  await assert.rejects(()=>f.db.batch([ins(f.db)]),/open_order_limit/);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM commerce_orders WHERE business_id=? AND state IN ('submitted','accepted','in_progress','ready')").bind(ids.bizA).first()).n,3);
});

test('parallel submissions cannot pass the cap',async t=>{
  const f=await makeFixture(t,'olim-race');
  await limit(f,ids.bizA,tok.ownerA,'PUT',{open_limit:5,expected_revision:0});
  const res=await Promise.allSettled(Array.from({length:20},()=>f.db.batch([ins(f.db)])));
  assert.equal(res.filter(x=>x.status==='fulfilled').length,5);assert.equal(res.filter(x=>x.status==='rejected').length,15);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM commerce_orders WHERE business_id=?").bind(ids.bizA).first()).n,5);
});

test('configuration is owner-only, tenant-scoped, revision-checked, bounded and audited',async t=>{
  const f=await makeFixture(t,'olim-auth');
  assert.equal((await limit(f,ids.bizA,tok.managerA)).status,404,'manager cannot read');
  assert.equal((await limit(f,ids.bizA,tok.staffA)).status,404);
  assert.equal((await limit(f,ids.bizA,tok.ownerB)).status,404,'other tenant');
  assert.equal((await limit(f,ids.bizA,tok.managerA,'PUT',{open_limit:9,expected_revision:0})).status,404);
  for(const bad of [0,1001,1.5,'9',null,-1])assert.equal((await limit(f,ids.bizA,tok.ownerA,'PUT',{open_limit:bad,expected_revision:0})).status,400,String(bad));
  assert.equal((await limit(f,ids.bizA,tok.ownerA,'PUT',{open_limit:9,expected_revision:0})).status,200);
  assert.equal((await limit(f,ids.bizA,tok.ownerA,'PUT',{open_limit:9,expected_revision:0})).status,409,'stale revision');
  assert.equal((await limit(f,ids.bizA,tok.ownerA,'PUT',{open_limit:12,expected_revision:1})).body.revision,2);
  assert.equal((await limit(f,ids.bizB,tok.ownerA,'PUT',{open_limit:9,expected_revision:0})).status,404,'cannot set another business');
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM identity_audit WHERE business_id=? AND action='orders.limit.set'").bind(ids.bizA).first()).n,2);
});
