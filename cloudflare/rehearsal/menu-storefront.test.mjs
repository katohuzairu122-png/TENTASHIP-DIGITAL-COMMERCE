// NEW-TDC-07-R02: customer menu, item pictures, item-linked requests, negotiation and order conversion through the real Worker route table and D1.
// Synthetic data only. Not a browser or hosted acceptance (see scripts/r02_acceptance.py for the real-browser run).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Miniflare} from 'miniflare';
import {makeFixture,ids} from './attendance-fixture.mjs';
import {createMediaReader} from './r2-media-d1.mjs';
const png=readFileSync(new URL('../../scripts/r02/images/cappuccino.png',import.meta.url)).toString('base64');
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
async function world(t,name){
  let reader=null;const r2=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',r2Buckets:{M:name+'-r2'}});t.after(()=>r2.dispose());
  const f=await makeFixture(t,name,{loadMedia:(...a)=>reader(...a)});reader=createMediaReader(f.db,await r2.getR2Bucket('M'),'7'.repeat(32));
  const call=f.call,ok=async(p,m,d,tk,s=200)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,p+' '+JSON.stringify(r.body));return r.body;};
  const cred={email:'menu-merchant@example.invalid',password:'synthetic-menu-pass'};
  const reg=await ok('/api/v1/pcom/register','POST',{account_name:'Synthetic owner',phone:'+256000000000',business_name:'The <b>Coffee</b> House',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:'a'.repeat(32),...cred},undefined,201);
  const b=reg.profile.id,br=reg.profile.default_location.id,biz='/api/v1/businesses/'+b,{access_token:tk}=await ok('/api/v1/auth/login','POST',cred);
  return {f,call,ok,b,br,biz,tk};
}
test('menu: pictures are public only while published, private to the owning tenant; page escapes content and hides stock numbers',async t=>{
  const w=await world(t,'menu-media'),{f,call,ok,b,br,biz,tk}=w;
  const cat=(await ok(biz+'/catalogues','POST',{name:'Our menu'},tk,201)).id,cp=biz+'/catalogues/'+cat,rev=async()=>(await ok(cp,'GET',undefined,tk)).revision;
  const mk=async(name,desc,price,avail,qty)=>{const e=(await ok(cp+'/entries','POST',{name,kind:'product'},tk,201)).id;
    await ok(cp+'/entries/'+e+'/details','PUT',{expected_revision:await rev(),details:{description:desc,specifications:{Availability:avail},...(price?{price:{currency:'KWD',amount_minor:price}}:{})}},tk);
    await ok(cp+'/entries/'+e+'/images','POST',{expected_revision:await rev(),alt:name,base64:png},tk,201);
    if(qty!==null)await ok(biz+'/branches/'+br+'/inventory','POST',{catalogue_id:cat,entry_id:e,on_hand:qty,threshold:0},tk,201);return e;};
  const e1=await mk('Cappuccino <script>alert(1)</script>','Hot & frothy',1500,'In stock',20),e2=await mk('Iced latte','Cold',1750,'Temporarily unavailable',0),e3=await mk('Custom cake','To order',null,'Made to order',null);
  const detail=await ok(cp,'GET',undefined,tk),media=detail.draft.entries.find(e=>e.id===e1).details.media[0].url;
  assert.equal((await call(media)).status,404,'draft image is not public');
  await f.db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1,requests=1 WHERE business_id=?').bind(b).run();
  await ok(biz+'/pcom/storefront','PUT',{catalogue_id:cat,alias:'menu-house',expected_revision:(await ok(biz+'/pcom/storefront','GET',undefined,tk)).revision},tk);
  await ok(cp+'/publish','POST',{expected_revision:await rev()},tk);
  const img=await call(media);assert.equal(img.status,200);assert.equal(img.headers.get('content-type'),'image/png');assert.equal(new Uint8Array(await img.arrayBuffer())[1],0x50,'PNG signature');
  const page=await call('/shop/'+b),html=await page.text();
  assert.equal(page.status,200);assert.match(page.headers.get('content-security-policy'),/default-src 'self'/);
  assert.ok(html.includes('The &lt;b&gt;Coffee&lt;/b&gt; House')&&!html.includes('<b>Coffee')&&!html.includes('<script>alert'),'business and item text escaped');
  assert.ok(html.includes('In stock')&&html.includes('Out of stock')&&html.includes('Available to order')&&html.includes('Request price')&&html.includes('KWD 1.500'));
  assert.ok(!html.includes('+256000000000'),'no private contact');assert.ok(!/available[^<]{0,12}20\b|on_hand|"20"/i.test(html),'no stock quantity on the public page');
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html),'no inline script');
  assert.equal((await call('/shop/'+b+'/item/'+e1)).status,200);assert.equal((await call('/shop/'+b+'/item/'+id32('9'))).status,404);
  // Private preview: owner yes, other tenant and anonymous no.
  assert.equal((await call('/api/v1/businesses/'+b+'/images/'+media.slice(7),'GET',undefined,tk)).status,200);
  assert.ok([401,404].includes((await call('/api/v1/businesses/'+b+'/images/'+media.slice(7))).status),'anonymous denied');
  assert.equal((await call('/api/v1/businesses/'+ids.bizB+'/images/'+media.slice(7),'GET',undefined,tk)).status,404,'foreign tenant path');
  // Withdrawal revokes the public picture and page.
  await ok(cp+'/unpublish','POST',{expected_revision:await rev()},tk);
  assert.equal((await call(media)).status,404,'withdrawn image not served');assert.equal((await call('/shop/'+b)).status,404);
});
const id32=c=>c.repeat(32);
test('menu requests: ask, offer, counter-offer, accept and conversion; bound storefront stays honest; cross-tenant isolation',async t=>{
  const w=await world(t,'menu-negotiation'),{f,call,ok,b,br,biz,tk}=w;
  const cat=(await ok(biz+'/catalogues','POST',{name:'Menu'},tk,201)).id,cp=biz+'/catalogues/'+cat,rev=async()=>(await ok(cp,'GET',undefined,tk)).revision;
  const e=(await ok(cp+'/entries','POST',{name:'Cappuccino',kind:'product'},tk,201)).id;
  await ok(cp+'/entries/'+e+'/details','PUT',{expected_revision:await rev(),details:{description:'x',price:{currency:'KWD',amount_minor:1500}}},tk);
  await f.db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1,requests=1 WHERE business_id=?').bind(b).run();
  await ok(cp+'/publish','POST',{expected_revision:await rev()},tk);
  const req='/api/v1/public/commerce/store/'+cat+'/requests';
  // Default: requests are opt-in; the customer page learns this from the existing public endpoint.
  assert.ok(!(await ok(req)).modes.includes('quote'),'requests disabled by default');
  const secret='1'.repeat(64),conf=await ok(req);
  assert.equal((await call(req,'POST',{kind:'quote',version:conf.version,branch_id:conf.branches?.[0]?.id??br,request_token:secret,details:{entry_id:e,quantity:2,requirements:'[Price offer] hello',variant_sku:null}})).status>=400,true,'submission refused while disabled');
  await ok(cp+'/request-modes','PUT',{kind:'quote',enabled:true},tk);await ok(cp+'/ordering','PUT',{enabled:true},tk);
  const c2=await ok(req),submit=async(token,text,st=201)=>ok(req,'POST',{kind:'quote',version:c2.version,branch_id:c2.branches[0].id,request_token:token,details:{entry_id:e,quantity:2,requirements:text,variant_sku:null}},undefined,st);
  const r=await submit(secret,'[Price offer] Can you do 2.500? · Offered KWD 2.500');
  assert.equal((await submit(secret,'[Price offer] Can you do 2.500? · Offered KWD 2.500',200)).id,r.id,'idempotent retry');
  assert.equal((await J(await call(req,'POST',{kind:'quote',version:c2.version,branch_id:c2.branches[0].id,request_token:'2'.repeat(64),details:{entry_id:e,quantity:2,requirements:'line\nbreak',variant_sku:null}}))).status,400,'control characters rejected');
  const g='/api/v1/public/requests/'+r.id,mine=await ok(g,'GET',undefined,secret);assert.equal(mine.state,'submitted');assert.equal(mine.payment_taken,false);
  assert.equal((await call(g,'GET',undefined,'3'.repeat(64))).status,404,'wrong customer key');
  const list=await ok(biz+'/commercial-requests','GET',undefined,tk);assert.equal(list.items.length,1);assert.match(list.items[0].payload.requirements,/Offered KWD 2.500/);
  // Other tenant cannot see it.
  assert.equal((await call('/api/v1/businesses/'+ids.bizB+'/commercial-requests','GET',undefined,tk)).status,404);
  const offer=async(rv,amount,terms)=>ok(biz+'/commercial-requests/'+r.id,'POST',{action:'offer',expected_revision:rv,offer:{currency:'KWD',amount_minor:amount,terms,expires_at:Math.floor(Date.now()/1000)+3600}},tk);
  let v=await offer(list.items[0].revision,2700,'Two for 2.700');assert.equal(v.state,'offered');
  v=await ok(g,'POST',{action:'counter',expected_revision:(await ok(g,'GET',undefined,secret)).revision,amount_minor:2600,currency:'KWD',terms:'please'},secret);
  assert.equal(v.state,'submitted');assert.ok(v.history.some(h=>h.details?.counteroffer?.amount_minor===2600),'counter-offer is on the merchant-visible history');
  const mv=await ok(biz+'/commercial-requests/'+r.id,'GET',undefined,tk);v=await offer(mv.revision,2600,'Agreed');
  v=await ok(g,'POST',{action:'accept',expected_revision:v.revision,},secret);assert.equal(v.state,'accepted');
  const pv=await ok(g+'/conversion','GET',undefined,secret);assert.equal(pv.status,'preview');
  await ok(g+'/conversion','POST',{expected_revision:pv.request_revision,amount_minor:pv.estimate.totals[0].amount_minor,currency:pv.estimate.totals[0].currency},secret);
  const done=await ok(biz+'/commercial-requests/'+r.id+'/convert','POST',{expected_revision:(await ok(biz+'/commercial-requests/'+r.id,'GET',undefined,tk)).revision},tk);
  assert.equal(done.state,'submitted');assert.equal((await ok(biz+'/orders','GET',undefined,tk)).items.length,1,'order visible to merchant');
  assert.equal((await ok(g,'GET',undefined,secret)).conversion.status,'converted','and to the customer');
  // A catalogue bound to a personal storefront keeps its own consent controls: negotiation works, order conversion fails closed.
  await ok(biz+'/pcom/storefront','PUT',{catalogue_id:cat,alias:'menu-bound',expected_revision:(await ok(biz+'/pcom/storefront','GET',undefined,tk)).revision},tk);
  const c3=await ok(req),s2='4'.repeat(64),r2=await ok(req,'POST',{kind:'quote',version:c3.version,branch_id:c3.branches[0].id,request_token:s2,details:{entry_id:e,quantity:1,requirements:'[Availability question]',variant_sku:null}},undefined,201);
  const mv2=await ok(biz+'/commercial-requests/'+r2.id,'GET',undefined,tk);await ok(biz+'/commercial-requests/'+r2.id,'POST',{action:'offer',expected_revision:mv2.revision,offer:{currency:'KWD',amount_minor:1500,terms:'yes',expires_at:Math.floor(Date.now()/1000)+3600}},tk);
  const g2='/api/v1/public/requests/'+r2.id;await ok(g2,'POST',{action:'accept',expected_revision:(await ok(g2,'GET',undefined,s2)).revision},s2);
  assert.equal((await call(g2+'/conversion','GET',undefined,s2)).status>=400,true,'bound storefront: no order conversion through the negotiated-quote path');
});
