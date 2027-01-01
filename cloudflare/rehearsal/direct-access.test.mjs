// TCDC-UAT-01/02 direct merchant access: three businesses under ONE account, each with its own stable link and QR code that opens only
// that business's approved menu, without discovery, selector or registration. Synthetic data; real Worker route table and D1.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture} from './attendance-fixture.mjs';
import {approve} from './approval-fixture.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
test('three businesses, one account: distinct stable links and QR codes open only their own approved menu',async t=>{
  const f=await makeFixture(t,'direct-access'),call=f.call,ok=async(p,m,d,tk,s=200)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,p+' '+JSON.stringify(r.body));return r.body;};
  const cred={email:'direct-owner@example.invalid',password:'synthetic-direct-pass'};
  const prof=(name,key)=>({account_name:'Synthetic owner',phone:'+256000000000',business_name:name,legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:key.repeat(32)});
  const first=await ok('/api/v1/pcom/register','POST',{...prof('Alpha Cafe','a'),...cred},undefined,201);
  const {access_token:tk}=await ok('/api/v1/auth/login','POST',cred);
  const two=await ok('/api/v1/pcom/profiles','POST',prof('Bravo Salon','b'),tk,201),three=await ok('/api/v1/pcom/profiles','POST',prof('Charlie Shop','c'),tk,201);
  const biz=[[first.profile.id,'Alpha Cafe','alpha-cafe','Alpha latte'],[two.id??two.profile?.id,'Bravo Salon','bravo-salon','Bravo haircut'],[three.id??three.profile?.id,'Charlie Shop','charlie-shop','Charlie radio']];
  const links=[];
  for(const [b,name,alias,item] of biz){
    const base='/api/v1/businesses/'+b,cat=(await ok(base+'/catalogues','POST',{name:name+' menu'},tk,201)).id,cp=base+'/catalogues/'+cat,rev=async()=>(await ok(cp,'GET',undefined,tk)).revision;
    await ok(cp+'/entries','POST',{name:item,kind:'product'},tk,201);
    // Before approval nothing is reachable by any direct route.
    await f.db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1 WHERE business_id=?').bind(b).run();
    await ok(base+'/pcom/storefront','PUT',{catalogue_id:cat,alias,expected_revision:(await ok(base+'/pcom/storefront','GET',undefined,tk)).revision},tk);
    assert.equal((await call('/shop/'+b)).status,404,name+': unapproved menu is not exposed by the business id link');
    assert.equal((await call('/s/'+alias)).status,404,name+': unapproved menu is not exposed by the short link');
    assert.equal((await call(base+'/pcom/storefront/qr','GET',undefined,tk)).status,404,name+': no QR for unpublished/unapproved menu');
    await approve(f.db,b);await ok(cp+'/publish','POST',{expected_revision:await rev()},tk);
    links.push({b,name,alias,item,base,cat,cp,rev});
  }
  const html={};
  for(const l of links){
    const bshort=await call('/b/'+l.alias);assert.equal(bshort.status,302);assert.equal(bshort.headers.get('location'),'/shop/'+l.b,'/b/ is an equivalent alias of /s/');const short=await call('/s/'+l.alias);assert.equal(short.status,302);assert.equal(short.headers.get('location'),'/shop/'+l.b,'short link goes straight to that business, never via discovery');
    const page=await call('/shop/'+l.b);assert.equal(page.status,200);html[l.b]=await page.text();
    assert.ok(html[l.b].includes(l.item)&&html[l.b].includes(l.name),l.name+' page shows its own business and item');
    const qr=await call(l.base+'/pcom/storefront/qr','GET',undefined,tk);assert.equal(qr.status,200);assert.equal(qr.headers.get('content-type'),'image/svg+xml; charset=utf-8');l.qr=await qr.text();assert.ok(l.qr.startsWith('<svg'));
  }
  for(const a of links)for(const b of links)if(a!==b){assert.ok(!html[a.b].includes(b.item)&&!html[a.b].includes(b.name),a.name+' page never shows '+b.name);assert.notEqual(a.qr,b.qr,'distinct QR codes');}
  // The QR destination is the stable business path (checked by encoding round-trip of the matrix is not available here): same bytes on repeat.
  for(const l of links)assert.equal(await (await call(l.base+'/pcom/storefront/qr','GET',undefined,tk)).text(),l.qr,'QR is stable');
  // Ordinary updates (new product, price, republish) keep the same link and QR.
  const l0=links[0];await ok(l0.cp+'/entries','POST',{name:'Extra item',kind:'product'},tk,201);
  await ok(l0.cp+'/unpublish','POST',{expected_revision:await l0.rev()},tk);await ok(l0.cp+'/publish','POST',{expected_revision:await l0.rev()},tk);
  assert.equal((await call('/s/'+l0.alias)).headers.get('location'),'/shop/'+l0.b);assert.ok((await (await call('/shop/'+l0.b)).text()).includes('Extra item'));
  assert.equal(await (await call(l0.base+'/pcom/storefront/qr','GET',undefined,tk)).text(),l0.qr,'QR unchanged by catalogue updates');
  // Merchant isolation: one business's QR cannot be fetched for another tenant without membership; anonymous denied.
  assert.ok([401,404].includes((await call(l0.base+'/pcom/storefront/qr')).status));
  // Suspension (publication flag withdrawn by the institution) closes every direct path for that business only.
  await f.db.prepare('UPDATE pcom_profiles SET publication=0 WHERE business_id=?').bind(links[1].b).run();
  assert.equal((await call('/shop/'+links[1].b)).status,404);assert.equal((await call('/s/'+links[1].alias)).status,404);assert.equal((await call('/b/'+links[1].alias)).status,404);assert.equal((await call('/shop/'+links[1].b+'/item/'+'0'.repeat(32))).status,404);
  assert.equal((await call(links[1].base+'/pcom/storefront/qr','GET',undefined,tk)).status,404,'no QR for a suspended menu');
  assert.equal((await call('/shop/'+links[0].b)).status,200,'other businesses unaffected');assert.equal((await call('/shop/'+links[2].b)).status,200);
  // The direct page does not demand registration or send customers to discovery.
  const direct=await call('/shop/'+links[2].b);assert.equal(direct.status,200);assert.ok(!direct.headers.get('location'));assert.ok(!/type="password"|name="search"|id="search"/.test(html[links[2].b]),'no login or search gate in front of the menu');
});
