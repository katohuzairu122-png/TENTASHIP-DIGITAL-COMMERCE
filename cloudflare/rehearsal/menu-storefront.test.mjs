// NEW-TDC-07-R02: customer menu, item pictures, item-linked requests, negotiation and order conversion through the real Worker route table and D1.
// Synthetic data only. Not a browser or hosted acceptance (see scripts/r02_acceptance.py for the real-browser run).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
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
  // NEW-TDC-R03: the accepted quotation converts through the explicit personal checkout (separate consent, cash only, no payment).
  const ck=g2+'/conversion/checkout',ts=Math.floor(Date.now()/1000);
  assert.equal((await call(ck,'POST',{mode:'collection'},s2)).status,409,'checkout unavailable until the merchant enables a mode');
  await f.db.prepare('INSERT INTO pcom_checkout_settings VALUES (?,1,1,0,?)').bind(b,ts).run();
  const pre=await ok(ck,'POST',{mode:'collection'},s2);
  assert.equal(pre.status,'preview');assert.equal(pre.checkout.amount_minor,1500);assert.equal(pre.checkout.payment_method,'cash_on_collection');
  const body={mode:'collection',expected_revision:pre.request_revision,customer_name:'Synthetic Customer',customer_phone:'+96550000000',delivery_destination:'',consent:{accepted:true,settings_revision:1,payment_method:'cash_on_collection',currency:'KWD',amount_minor:1500}};
  assert.equal((await call(ck,'POST',{...body,consent:{...body.consent,amount_minor:1400}},s2)).status,409,'manipulated total rejected');
  assert.equal((await call(ck,'POST',{...body,consent:{...body.consent,accepted:false}},s2)).status,400,'explicit consent required');
  assert.equal((await call(ck,'POST',{...body,customer_phone:'12345'},s2)).status,400,'phone format');
  assert.equal((await call(ck,'POST',body,'5'.repeat(64))).status,404,'wrong customer key');
  assert.equal((await call(ck,'POST',{...body,mode:'delivery',delivery_destination:'x',consent:{...body.consent,payment_method:'cash_on_delivery'}},s2)).status,409,'disabled mode refused');
  const made=await ok(ck,'POST',body,s2);
  assert.equal(made.status,'converted');assert.equal(made.created,true);assert.equal(made.checkout.customer_phone,undefined,'no contact data on the guest response');
  const again=await ok(ck,'POST',body,s2);assert.equal(again.id,made.id);assert.equal(again.created,false,'idempotent retry');
  assert.equal((await call(ck,'POST',{...body,customer_name:'Someone Else'},s2)).status,409,'changed payload conflicts');
  const priv=await ok(biz+'/orders/'+made.id+'/pcom-checkout','GET',undefined,tk);assert.equal(priv.customer_phone,'+96550000000','contact is merchant-private only');
  assert.equal((await ok(g2,'GET',undefined,s2)).state,'completed');
  assert.equal((await ok(biz+'/orders','GET',undefined,tk)).items.filter(o=>o.id===made.id)[0].state,'submitted','merchant must still accept; no stock allocated');
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM commerce_orders WHERE request_hash=?').bind(createHash('sha256').update(s2).digest('hex')).first('n')),1,'exactly one order');
  // Delivery: the flat zone fee is added to the consented total; unknown zones and stale consent are refused.
  await ok(biz+'/pcom/checkout','PUT',{collection:true,delivery:true,expected_revision:1,delivery_zones:[{code:'near',label:'Near',currency:'KWD',amount_minor:500}]},tk);
  const s3='6'.repeat(64),c4=await ok(req),r3=await ok(req,'POST',{kind:'quote',version:c4.version,branch_id:c4.branches[0].id,request_token:s3,details:{entry_id:e,quantity:1,requirements:'[Request order]',variant_sku:null}},undefined,201);
  const mv3=await ok(biz+'/commercial-requests/'+r3.id,'GET',undefined,tk);await ok(biz+'/commercial-requests/'+r3.id,'POST',{action:'offer',expected_revision:mv3.revision,offer:{currency:'KWD',amount_minor:1500,terms:'ok',expires_at:ts+3600}},tk);
  const g3='/api/v1/public/requests/'+r3.id,ck3=g3+'/conversion/checkout';await ok(g3,'POST',{action:'accept',expected_revision:(await ok(g3,'GET',undefined,s3)).revision},s3);
  assert.equal((await call(ck3,'POST',{mode:'delivery'},s3)).status,409,'zone required when zones are configured');
  const pre3=await ok(ck3,'POST',{mode:'delivery',zone_code:'near'},s3);assert.equal(pre3.checkout.amount_minor,2000);assert.equal(pre3.checkout.delivery_fee_minor,500);
  const d3={mode:'delivery',zone_code:'near',expected_revision:pre3.request_revision,customer_name:'Synthetic Customer',customer_phone:'+96550000001',delivery_destination:'Synthetic street 1',consent:{accepted:true,settings_revision:2,payment_method:'cash_on_delivery',currency:'KWD',amount_minor:2000,zone_code:'near'}};
  assert.equal((await call(ck3,'POST',{...d3,consent:{...d3.consent,settings_revision:1}},s3)).status,409,'stale settings revision refused');
  const m3=await ok(ck3,'POST',d3,s3);assert.equal(m3.created,true);assert.equal(m3.checkout.amount_minor,2000);
});
test('request message thread: immutable, bounded, idempotent, private to the two parties and never changes request state',async t=>{
  const w=await world(t,'menu-thread'),{f,call,ok,b,br,biz,tk}=w;
  const cat=(await ok(biz+'/catalogues','POST',{name:'Menu'},tk,201)).id,cp=biz+'/catalogues/'+cat,rev=async()=>(await ok(cp,'GET',undefined,tk)).revision;
  const e=(await ok(cp+'/entries','POST',{name:'Tea',kind:'product'},tk,201)).id;
  await ok(cp+'/entries/'+e+'/details','PUT',{expected_revision:await rev(),details:{description:'x',price:{currency:'KWD',amount_minor:500}}},tk);
  await f.db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1,requests=1 WHERE business_id=?').bind(b).run();
  await ok(cp+'/publish','POST',{expected_revision:await rev()},tk);await ok(cp+'/request-modes','PUT',{kind:'quote',enabled:true},tk);
  const req='/api/v1/public/commerce/store/'+cat+'/requests',conf=await ok(req),secret='8'.repeat(64);
  const r=await ok(req,'POST',{kind:'quote',version:conf.version,branch_id:conf.branches[0].id,request_token:secret,details:{entry_id:e,quantity:1,requirements:'[Question]',variant_sku:null}},undefined,201);
  const g='/api/v1/public/requests/'+r.id,mg=biz+'/commercial-requests/'+r.id;
  const k=n=>String(n).padStart(32,'0');
  const before=await ok(g,'GET',undefined,secret);
  await ok(g+'/messages','POST',{body:'Is it hot?',message_key:k(1)},secret);
  assert.equal((await ok(g+'/messages','POST',{body:'Is it hot?',message_key:k(1)},secret)).posted,true,'idempotent retry');
  assert.equal((await call(g+'/messages','POST',{body:'different',message_key:k(1)},secret)).status,409,'same key with a different body conflicts');
  await ok(mg+'/messages','POST',{body:'Yes, freshly brewed.',message_key:k(2)},tk);
  let thread=await ok(g+'/messages','GET',undefined,secret);assert.deepEqual(thread.items.map(m=>m.author),['customer','merchant']);
  assert.equal((await ok(mg+'/messages','GET',undefined,tk)).items.length,2);
  assert.equal(JSON.stringify(thread).includes(k(1)),false,'message keys are not exposed');
  assert.equal((await ok(g,'GET',undefined,secret)).revision,before.revision,'messages never change the request revision');
  assert.equal((await call(g+'/messages','GET',undefined,'9'.repeat(64))).status,404,'wrong customer key');
  assert.equal((await call(g+'/messages','POST',{body:'x',message_key:k(3)},'9'.repeat(64))).status,404);
  assert.equal((await call('/api/v1/businesses/'+ids.bizB+'/commercial-requests/'+r.id+'/messages','GET',undefined,tk)).status,404,'cross-tenant isolation');
  assert.equal((await call(g+'/messages','POST',{body:'bad\nline',message_key:k(4)},secret)).status,400,'control characters refused');
  assert.equal((await call(g+'/messages','POST',{body:'x'.repeat(501),message_key:k(5)},secret)).status,400,'length bound');
  assert.equal((await call(g+'/messages','POST',{body:'hi',message_key:'short'},secret)).status,400);
  await assert.rejects(f.db.prepare("UPDATE request_messages SET body='x'").run(),/immutable message/);
  await assert.rejects(f.db.prepare("DELETE FROM request_messages").run(),/immutable message/);
  for(let i=10;i<58;i++)await ok(mg+'/messages','POST',{body:'m'+i,message_key:k(i)},tk); // merchant writes are not guest-rate-limited
  assert.equal((await call(g+'/messages','POST',{body:'one too many',message_key:k(99)},secret)).status,409,'50 message cap');
  assert.equal((await call(mg+'/messages','POST',{body:'one too many',message_key:k(98)},tk)).status,409,'cap applies to the merchant too');
  // Closed requests refuse new messages but keep history readable.
  const mv=await ok(mg,'GET',undefined,tk);await ok(mg,'POST',{action:'reject',expected_revision:mv.revision},tk);
  assert.equal((await call(g+'/messages','POST',{body:'late',message_key:k(100)},secret)).status,409,'closed request');
  assert.equal((await ok(g+'/messages','GET',undefined,secret)).items.length,50);
});
