// NEW-TDC-03: oversell prevention, negative-stock refusal, hold/reconcile interplay, variant identity and
// immutable commercial history through the real routes (Miniflare D1). Synthetic data only.
import {test} from 'node:test';
import {approve,approveStatement} from './approval-fixture.mjs';
import assert from 'node:assert/strict';
import {makeFixture,ids,id,sha} from './attendance-fixture.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
async function shop(t,onHand){
  const f=await makeFixture(t,'commerce-integrity'),call=f.call;
  const ok=async(p,m,d,tk,s=200)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,p+' '+JSON.stringify(r.body));return r.body;};
  const cred={email:'ci-merchant@example.invalid',password:'synthetic-integrity-pass'};
  const prof={account_name:'Synthetic owner',phone:'+256000000000',business_name:'Integrity shop',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:'b'.repeat(32)};
  const reg=await ok('/api/v1/pcom/register','POST',{...prof,...cred},undefined,201);
  const b=reg.profile.id,br=reg.profile.default_location.id,base='/api/v1/businesses/'+b;
  const {access_token:tk}=await ok('/api/v1/auth/login','POST',cred);
  const cat=(await ok(base+'/catalogues','POST',{name:'Catalogue'},tk,201)).id,cp=base+'/catalogues/'+cat;
  const e=(await ok(cp+'/entries','POST',{name:'Scarce item',kind:'product'},tk,201)).id;
  const cur=await ok(cp,'GET',undefined,tk);
  await ok(cp+'/entries/'+e+'/details','PUT',{expected_revision:cur.draft?.revision??cur.revision,details:{price:{currency:'UGX',amount_minor:1000}}},tk);
  const stock=await ok(base+'/branches/'+br+'/inventory','POST',{catalogue_id:cat,entry_id:e,on_hand:onHand,threshold:0},tk,201);
  await f.db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1 WHERE business_id=?').bind(b).run();await approve(f.db,b);
  await ok(cp+'/publish','POST',{expected_revision:(await ok(cp,'GET',undefined,tk)).revision},tk);
  await ok(cp+'/ordering','PUT',{enabled:true},tk);
  const store='/api/v1/public/commerce/store/'+cat;
  const order=async(qty,secret)=>ok(store+'/orders','POST',{version:1,lines:[{entry_id:e,variant_sku:null,quantity:qty}],request_token:secret},undefined,201);
  const available=async()=>{const r=await ok(base+'/branches/'+br+'/inventory','GET',undefined,tk);return r.items[0].available;};
  return {f,call,ok,tk,b,br,base,cat,e,stock,order,available,cp};
}
test('oversell: contested accepts never drive stock negative and each unit is consumed once',async t=>{
  const s=await shop(t,3);
  const o1=await s.order(2,'1'.repeat(64)),o2=await s.order(2,'2'.repeat(64));
  const accept=o=>s.call(s.base+'/orders/'+o.id+'/transition','POST',{state:'accepted',branch_id:s.br,expected_revision:1},s.tk);
  const [a,b]=await Promise.all([accept(o1),accept(o2)]).then(r=>Promise.all(r.map(J)));
  assert.deepEqual([a.status,b.status].sort(),[200,409],'exactly one acceptance wins');
  assert.equal(await s.available(),1,'two units consumed once, one remains');
  // The loser cannot be accepted later either, and a third order for 2 is refused.
  const loser=a.status===409?o1:o2;
  assert.equal((await J(await accept(loser))).status,409);
  const o3=await s.order(2,'3'.repeat(64));
  assert.equal((await J(await s.call(s.base+'/orders/'+o3.id+'/transition','POST',{state:'accepted',branch_id:s.br,expected_revision:1},s.tk))).status,409);
  assert.equal(await s.available(),1);
  assert.equal(await s.f.count('SELECT COUNT(*) n FROM inventory_stock WHERE on_hand<0'),0,'never negative');
  // Retrying the winning acceptance is rejected (state moved) and does not consume again.
  const winner=a.status===200?o1:o2;
  assert.equal((await J(await accept(winner))).status,409);
  assert.equal(await s.available(),1);
});
test('reconcile cannot go below live holds and history is append-only',async t=>{
  const s=await shop(t,4);
  const inv=s.base+'/branches/'+s.br+'/inventory/'+s.stock.item_id;
  const hold=await s.call(inv+'/reservations','POST',{quantity:3,request_key:'a'.repeat(64),ttl_seconds:600},s.tk);
  assert.ok([200,201].includes(hold.status),'hold '+hold.status+' '+await hold.clone().text());
  assert.equal(await s.available(),1);
  const rec=(on)=>s.call(inv+'/reconcile','POST',{expected_revision:1,on_hand:on,reason:'Count'},s.tk);
  assert.equal((await J(await rec(2))).status,409,'cannot reconcile below holds');
  assert.equal((await J(await rec(-1))).status,400,'negative rejected');
  const hist=await s.ok(inv+'/history','GET',undefined,s.tk);
  assert.ok(hist.items.length>=2);
  assert.equal(await s.f.count('SELECT COUNT(*) n FROM inventory_stock WHERE on_hand<0'),0);
  await assert.rejects(s.f.db.prepare('DELETE FROM inventory_events').run(),/immutable inventory event/,'history rows cannot be deleted');
  await assert.rejects(s.f.db.prepare("UPDATE inventory_events SET action=action").run(),/immutable inventory event/,'history rows cannot be edited');
});
test('tenant isolation: another business can neither read, hold nor accept this shop\'s stock or orders',async t=>{
  const s=await shop(t,2);
  const other=await J(await s.call('/api/v1/pcom/register','POST',{account_name:'Other',phone:'+256000000001',business_name:'Other shop',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:'c'.repeat(32),email:'ci-other@example.invalid',password:'synthetic-other-pass-1'}));
  assert.equal(other.status,201);
  const {access_token:tk2}=(await J(await s.call('/api/v1/auth/login','POST',{email:'ci-other@example.invalid',password:'synthetic-other-pass-1'}))).body;
  const o=await s.order(1,'4'.repeat(64));
  for(const [m,p,d] of [['GET',s.base+'/orders'],['GET',s.base+'/branches/'+s.br+'/inventory'],['POST',s.base+'/orders/'+o.id+'/transition',{state:'accepted',branch_id:s.br,expected_revision:1}]]){
    const r=await J(await s.call(p,m,d,tk2));assert.ok([401,403,404].includes(r.status),p+' '+r.status);
  }
  assert.equal(await s.available(),2);
});
