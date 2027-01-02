// Business Link: table and product QR codes. Reuses migration 0007 destinations (/q/{id}); no new tables. Synthetic data; real Worker route table and D1.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture} from './attendance-fixture.mjs';
import {approve} from './approval-fixture.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
test('table and product QR codes: stable opaque image, scoped page, revocable, tenant-isolated',async t=>{
  const f=await makeFixture(t,'context-qr'),call=f.call,ok=async(p,m,d,tk,s=200)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,p+' '+JSON.stringify(r.body));return r.body;};
  const prof=(name,key)=>({account_name:'Synthetic owner',phone:'+256000000000',business_name:name,legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:key.repeat(32)});
  const cred={email:'ctx-owner@example.invalid',password:'synthetic-ctx-pass'},other={email:'ctx-other@example.invalid',password:'synthetic-other-pass'};
  const one=await ok('/api/v1/pcom/register','POST',{...prof('Table Cafe','a'),...cred},undefined,201);const b=one.profile.id;
  const two=await ok('/api/v1/pcom/register','POST',{...prof('Other Cafe','b'),...other},undefined,201);const b2=two.profile.id;
  const tk=(await ok('/api/v1/auth/login','POST',cred)).access_token,tk2=(await ok('/api/v1/auth/login','POST',other)).access_token;
  const base='/api/v1/businesses/'+b,cat=(await ok(base+'/catalogues','POST',{name:'Menu'},tk,201)).id,cp=base+'/catalogues/'+cat;
  const latte=(await ok(cp+'/entries','POST',{name:'Latte',kind:'product'},tk,201)).id,mocha=(await ok(cp+'/entries','POST',{name:'Mocha',kind:'product'},tk,201)).id;
  const loc=(await ok(base+'/pcom/locations','GET',undefined,tk)).items.find(l=>l.is_default).id;
  await f.db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1 WHERE business_id=?').bind(b).run();
  await ok(base+'/pcom/storefront','PUT',{catalogue_id:cat,alias:'table-cafe',expected_revision:(await ok(base+'/pcom/storefront','GET',undefined,tk)).revision},tk);
  await approve(f.db,b);await ok(cp+'/publish','POST',{expected_revision:(await ok(cp,'GET',undefined,tk)).revision},tk);
  const table=await ok(base+'/qr','POST',{catalogue_id:cat,kind:'table',label:'Table 4',branch_id:loc},tk,201);
  const prod=await ok(base+'/qr','POST',{catalogue_id:cat,kind:'product',label:'Latte card',target_id:latte},tk,201);
  // Print data: opaque destination, stable matrix, distinct per code, never accepts arbitrary redirects.
  const img=async(q,token=tk)=>call(base+'/qr/'+q+'/print','GET',undefined,token);
  const ti=await img(table.id);assert.equal(ti.status,200);const tj=await ti.json();assert.match(tj.destination,/^http:\/\/[^/]+\/q\/[a-f0-9]{32}$/);assert.ok(Array.isArray(tj.matrix)&&tj.matrix.length>=21);
  const pj=await (await img(prod.id)).json();assert.notEqual(tj.destination,pj.destination);assert.deepEqual((await (await img(table.id)).json()).matrix,tj.matrix,'stable');
  // Scanning: table shows the whole menu with its table label; product code shows only that product.
  const tp=await call('/q/'+table.id);assert.equal(tp.status,200);const thtml=await tp.text();assert.ok(thtml.includes('Latte')&&thtml.includes('Mocha'));
  const pp=await call('/q/'+prod.id);assert.equal(pp.status,200);const phtml=await pp.text();assert.ok(phtml.includes('Latte')&&!phtml.includes('Mocha'),'product code shows only its product');
  // Tenant isolation and anonymous denial; only GET.
  assert.ok([401,403,404].includes((await img(table.id,tk2)).status),'another tenant cannot fetch the image');
  assert.ok([401,404].includes((await call(base+'/qr/'+table.id+'/print')).status),'anonymous denied');
  assert.equal((await call(base+'/qr/'+table.id+'/print','POST',{},tk)).status,405);
  assert.ok([400,404].includes((await call(base+'/qr/'+'0'.repeat(32)+'/print','GET',undefined,tk)).status),'unknown id');
  // Revocation: a disabled code has no image and no page; the published menu is unaffected.
  await ok(base+'/qr/'+table.id,'PATCH',{status:'disabled',expected_revision:table.revision},tk);
  assert.equal((await img(table.id)).status,409);assert.equal((await call('/q/'+table.id)).status,404);assert.equal((await call('/shop/'+b)).status,200);
  // Other code unaffected.
  assert.equal((await img(prod.id)).status,200);assert.ok(b2!==b);
});
