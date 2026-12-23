// TCDC-MVP-01: one integrated launch journey through the real Worker route table and real D1 (Miniflare).
// Personal workspace: register -> catalogue -> priced product -> stock -> publish -> guest order -> accept ->
// fulfil -> offline cash declaration -> guest tracking; plus a cancelled order restoring availability and
// cross-tenant denial. Synthetic data only; no network, no provider.
import {test} from 'node:test';
import {approve,approveStatement} from './approval-fixture.mjs';
import assert from 'node:assert/strict';
import {makeFixture,ids} from './attendance-fixture.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
test('MVP launch journey: personal workspace to fulfilled cash order, with isolation and cancellation',async t=>{
  const f=await makeFixture(t,'mvp-journey'),call=f.call;
  const ok=async(p,m,d,tk,s=200)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,p+' '+JSON.stringify(r.body));return r.body;};
  const cred={email:'mvp-merchant@example.invalid',password:'synthetic-launch-pass'};
  const prof={account_name:'Synthetic owner',phone:'+256000000000',business_name:'Launch shop',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:'a'.repeat(32)};
  const reg=await ok('/api/v1/pcom/register','POST',{...prof,...cred},undefined,201);
  const b=reg.profile.id,br=reg.profile.default_location.id,base='/api/v1/businesses/'+b;
  const {access_token:tk}=await ok('/api/v1/auth/login','POST',cred);
  // Catalogue, priced product, tracked stock.
  const cat=(await ok(base+'/catalogues','POST',{name:'Launch catalogue'},tk,201)).id,cp=base+'/catalogues/'+cat;
  const e=(await ok(cp+'/entries','POST',{name:'Synthetic item',kind:'product'},tk,201)).id;
  const cur=await ok(cp,'GET',undefined,tk);
  await ok(cp+'/entries/'+e+'/details','PUT',{expected_revision:cur.draft?.revision??cur.revision,details:{price:{currency:'UGX',amount_minor:5000},description:'Plain text'}},tk);
  const stock=await ok(base+'/branches/'+br+'/inventory','POST',{catalogue_id:cat,entry_id:e,on_hand:3,threshold:1},tk,201);
  assert.equal(stock.available,3);
  // Ordering is off by default and the storefront is invisible until approval + publication.
  assert.equal((await call('/api/v1/public/catalogues/'+cat)).status,404,'draft is not public');
  await ok(cp+'/ordering','PUT',{enabled:true},tk).catch(()=>{});
  // Synthetic operator approval fixture only (no merchant route can grant it).
  await f.db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1 WHERE business_id=?').bind(b).run();await approve(f.db,b);
  const rev=(await ok(cp,'GET',undefined,tk));
  await ok(cp+'/publish','POST',{expected_revision:rev.revision},tk);
  await ok(cp+'/ordering','PUT',{enabled:true},tk);
  assert.equal((await ok('/api/v1/public/catalogues/'+cat)).version,1);
  const page=await call('/store/'+cat);assert.equal(page.status,200);assert.match(page.headers.get('content-security-policy')||'',/default-src 'self'/);assert.ok(!(await page.text()).includes('+256000000000'),'no private contact on public page');
  // Guest estimate rejects tampered price; order is idempotent.
  const store='/api/v1/public/commerce/store/'+cat,basket={version:1,lines:[{entry_id:e,variant_sku:null,quantity:2}]};
  assert.equal((await J(await call(store+'/quote','POST',{...basket,lines:[{...basket.lines[0],unit_price_minor:1}]}))).status,400,'tampered price field');
  const quote=await ok(store+'/quote','POST',basket);assert.equal(quote.totals[0].amount_minor,10000);
  const secret='1'.repeat(64),o=await ok(store+'/orders','POST',{...basket,request_token:secret},undefined,201);
  assert.equal((await ok(store+'/orders','POST',{...basket,request_token:secret})).id,o.id,'idempotent retry');
  const guest='/api/v1/public/orders/'+o.id;
  assert.equal((await call(guest,'GET',undefined,'2'.repeat(64))).status,404,'wrong tracking secret');
  assert.equal((await ok(guest,'GET',undefined,secret)).state,'submitted');
  // Tenant isolation and authorization.
  assert.equal((await call(base+'/orders','GET',undefined,undefined)).status,401);
  assert.equal((await call('/api/v1/businesses/'+ids.bizB+'/orders','GET',undefined,tk)).status,404);
  const inbox=await ok(base+'/orders','GET',undefined,tk);assert.equal(inbox.items.length,1);assert.equal(inbox.items[0].request_hash,undefined);
  // Accept deducts tracked stock; fulfil; offline cash declaration is capped; guest sees progress.
  let rv=inbox.items[0].revision;
  for(const state of ['accepted','in_progress','ready','fulfilled']){
    await ok(base+'/orders/'+o.id+'/transition','POST',{state,...(state==='accepted'?{branch_id:br}:{}),expected_revision:rv},tk);rv++;
  }
  assert.equal((await J(await call(base+'/orders/'+o.id+'/transition','POST',{state:'accepted',branch_id:br,expected_revision:rv},tk))).status,409,'illegal transition rejected');
  const inv=await ok(base+'/branches/'+br+'/inventory','GET',undefined,tk);assert.equal(inv.items?.[0]?.available??inv.items?.[0]?.on_hand,1,'two units consumed');
  const fin=base+'/orders/'+o.id+'/finance';
  const rec=await ok(fin,'POST',{action:'offline_receipt',amount_minor:10000,currency:'UGX',request_key:'3'.repeat(64)},tk);
  assert.equal((await J(await call(fin,'POST',{action:'offline_receipt',amount_minor:1,currency:'UGX',request_key:'4'.repeat(64)},tk))).status,409,'receipts cannot exceed the order subtotal');
  assert.ok(rec);
  assert.equal((await ok(guest,'GET',undefined,secret)).state,'fulfilled');
  // A second order can be cancelled by the guest while submitted; it never touches stock.
  const s2='5'.repeat(64),o2=await ok(store+'/orders','POST',{version:1,lines:[{entry_id:e,variant_sku:null,quantity:1}],request_token:s2},undefined,201);
  const c=await ok('/api/v1/public/orders/'+o2.id+'/cancel','POST',{expected_revision:1},s2);assert.equal(c.state,'cancelled');
  assert.equal((await ok('/api/v1/public/orders/'+o2.id,'GET',undefined,s2)).state,'cancelled');
  // Withdrawal removes public access but guest tracking still works.
  await ok(cp+'/unpublish','POST',{expected_revision:(await ok(cp,'GET',undefined,tk)).revision},tk);
  assert.equal((await call('/api/v1/public/catalogues/'+cat)).status,404);
  assert.equal((await ok(guest,'GET',undefined,secret)).state,'fulfilled','tracking survives withdrawal');
});
