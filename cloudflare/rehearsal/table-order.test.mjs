// Table-code ordering (provisional). Real Worker route table and D1 (Miniflare); synthetic data only.
// The journey: merchant opt-in (published snapshot) -> table menu -> basket -> server-priced review -> explicit consent -> existing order engine -> receipt.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createD1Application} from './application-d1.mjs';
import {approveStatement} from './approval-fixture.mjs';
import {makeFixture} from './attendance-fixture.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex'),id=n=>n.toString(16).padStart(32,'0');
async function boot(t,name){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:name}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'fixture'});
 const call=async(p,m='GET',d,tk)=>{const r=await app(new Request('http://127.0.0.1'+p,{method:m,headers:{...(tk?{Authorization:'Bearer '+tk}:{}),...(d===undefined?{}:{'Content-Type':'application/json'})},...(d===undefined?{}:{body:JSON.stringify(d)})}));return r;};
 return {db,call};
}
// One synthetic personal-storefront business (ids n*10+k); `flag` puts the owner's table-ordering opt-in into the published snapshot.
async function business(db,n,{flag=true,collection=1}={}){
 const [u,b,k,br,e,q,q2,qp]=Array.from({length:8},(_,i)=>id(n*10+i+1)),ts=Math.floor(Date.now()/1000),token=String(n).repeat(43).slice(0,43);
 const snap={id:k,name:'Table Cafe '+n,entries:[{id:e,kind:'product',name:'Latte',details:{price:{currency:'USD',amount_minor:300,discount_minor:null,bulk:[]}}}],groups:[],storefront:{business_link:{logo:null,cover:null,gallery:[],updates:[],...(flag?{table_ordering:true}:{})}}};
 await db.batch([
  db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'owner'+n+'@example.invalid','synthetic',ts),
  db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Merchant '+n,ts),
  db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,u),
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(token),u,ts+3600),
  db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(br,b,'Main','UTC'),
  db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(k,b,'Catalogue'),
  db.prepare('INSERT INTO catalogue_versions VALUES (?,?,1,?,?,?)').bind(b,k,JSON.stringify(snap),ts,u),
  db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Latte',NULL)").bind(e,b,k),
  db.prepare('INSERT INTO order_settings VALUES (?,?,1)').bind(b,k),
  db.prepare("INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision,contact_review,identity_review,eligibility_review,publication,orders) VALUES (?,'individual','personal','home','products','UG',1,1,1,1,1,1)").bind(b),
  approveStatement(db,b),
  db.prepare("INSERT INTO pcom_storefronts VALUES (?,?,1,?,?)").bind(b,k,'table-shop-'+n,ts),
  db.prepare('INSERT INTO pcom_checkout_settings VALUES (?,1,?,0,?)').bind(b,collection,ts),
  db.prepare("INSERT INTO qr_destinations(id,business_id,catalogue_id,kind,branch_id,label,target_id,created_at) VALUES (?,?,?,'table',?,'Table 4',NULL,?)").bind(q,b,k,br,ts),
  db.prepare("INSERT INTO qr_destinations(id,business_id,catalogue_id,kind,branch_id,label,target_id,created_at) VALUES (?,?,?,'table',?,'Table 5',NULL,?)").bind(q2,b,k,br,ts),
  db.prepare("INSERT INTO qr_destinations(id,business_id,catalogue_id,kind,branch_id,label,target_id,created_at) VALUES (?,?,?,'product',NULL,'Latte card',?,?)").bind(qp,b,k,e,ts)
 ]);
 return {u,b,k,br,e,q,q2,qp,token};
}
const lines=e=>[{entry_id:e,variant_sku:null,quantity:2}];
const submitBody=(w,over={})=>({version:1,lines:lines(w.e),mode:'collection',request_token:'7'.repeat(64),customer_name:'Synthetic customer',customer_phone:'+256000000000',delivery_destination:'',consent:{accepted:true,settings_revision:1,payment_method:'cash_on_collection',currency:'USD',amount_minor:600},...over});
const api=q=>'/api/v1/public/pcom/q/'+q;
const orders=db=>db.prepare('SELECT COUNT(*) n FROM commerce_orders').first('n');

test('table ordering: opt-in, review, explicit consent, existing engine, table context in the order and receipt',async t=>{
 const {db,call}=await boot(t,'table_order'),w=await business(db,1);
 // the table menu offers a basket; the checkout page carries the table context; nothing is ordered by looking
 const menu=await (await call('/q/'+w.q)).text();assert.ok(menu.includes('data-basket-endpoint="'+api(w.q)+'/quote"'));assert.ok(menu.includes('data-nav="basket"'));
 const page=await call('/q/'+w.q+'/checkout');assert.equal(page.status,200);const html=await page.text();
 assert.ok(html.includes('<span>Table:</span> <span data-user>Main / Table 4</span>')&&html.includes('data-endpoint="'+api(w.q)+'/quote"')&&html.includes('data-menu-href="/q/'+w.q+'"')&&html.includes('id="submit-order"'));
 assert.ok(!html.includes('Deliver it to me')&&html.includes('type="hidden"'));
 assert.equal((await call('/q/'+w.q+'/basket')).status,200);
 // server-priced review; no order exists yet
 const quote=await call(api(w.q)+'/quote','POST',{version:1,lines:lines(w.e),mode:'collection'});assert.equal(quote.status,200);const qb=await quote.json();
 assert.equal(qb.checkout.amount_minor,600);assert.equal(qb.table.context,'Main / Table 4');assert.equal(await orders(db),0);
 // consent is mandatory and exact; the manipulated total and a delivery request are refused; an extra qr field is not accepted
 assert.equal((await call(api(w.q)+'/orders','POST',submitBody(w,{consent:{accepted:false,settings_revision:1,payment_method:'cash_on_collection',currency:'USD',amount_minor:600}}))).status,400);
 assert.equal((await call(api(w.q)+'/orders','POST',submitBody(w,{consent:{accepted:true,settings_revision:1,payment_method:'cash_on_collection',currency:'USD',amount_minor:1}}))).status,409);
 assert.equal((await call(api(w.q)+'/orders','POST',submitBody(w,{mode:'delivery'}))).status,400);
 assert.equal((await call(api(w.q)+'/orders','POST',{...submitBody(w),qr_id:w.q2})).status,400);
 assert.equal(await orders(db),0,'every refusal left no order');
 // explicit submission through the existing engine
 const made=await call(api(w.q)+'/orders','POST',submitBody(w));assert.equal(made.status,201,await made.clone().text());const o=await made.json();
 const row=await db.prepare('SELECT * FROM commerce_orders WHERE id=?').bind(o.id).first();
 assert.equal(row.destination_kind,'q');assert.equal(row.destination_id,w.q);assert.equal(row.branch_id,w.br);assert.equal(row.context_label,'Table: Main / Table 4');assert.equal(row.state,'submitted');
 assert.equal((await db.prepare('SELECT mode,payment_method FROM pcom_checkout_orders WHERE order_id=?').bind(o.id).first()).payment_method,'cash_on_collection');
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM order_finance_events').first('n'),0,'no payment was recorded');
 // idempotent retry: same order; a different table with the same private key is a conflict, not a second order
 const again=await call(api(w.q)+'/orders','POST',submitBody(w));assert.equal(again.status,200);assert.equal((await again.json()).id,o.id);assert.equal(await orders(db),1);
 assert.equal((await call(api(w.q2)+'/orders','POST',submitBody(w))).status,409);assert.equal(await orders(db),1);
 assert.equal((await call(api(w.q)+'/recover','POST',undefined,'7'.repeat(64))).status,200);
 // receipt and private tracking keep the table; the merchant list shows it
 const rc=await (await call('/api/v1/public/orders/'+o.id+'/receipt','GET',undefined,'7'.repeat(64))).json();assert.equal(rc.table,'Main / Table 4');assert.notEqual(rc.payment.label,'Payment verified');
 const mine=await (await call('/api/v1/businesses/'+w.b+'/orders','GET',undefined,w.token)).json();assert.equal(mine.items[0].context_label,'Table: Main / Table 4');assert.equal(mine.items[0].branch_id,w.br);
});
test('table ordering is off by default, revocable, tenant-scoped and never authority',async t=>{
 const {db,call}=await boot(t,'table_order_gates');
 const off=await business(db,1,{flag:false}),on=await business(db,2);
 // no opt-in in the published snapshot: no basket, no quote, no order, no checkout page
 assert.ok(!(await (await call('/q/'+off.q)).text()).includes('data-basket-endpoint'));
 assert.equal((await call(api(off.q)+'/quote','POST',{version:1,lines:lines(off.e),mode:'collection'})).status,409);
 assert.equal((await call(api(off.q)+'/orders','POST',submitBody(off))).status,409);assert.notEqual((await call('/q/'+off.q+'/checkout')).status,200);
 // a product code, an unknown code and a code of another kind are not table codes
 for(const q of [on.qp,id(99999)])assert.equal((await call(api(q)+'/quote','POST',{version:1,lines:lines(on.e),mode:'collection'})).status,404);
 // the business comes from the code, so a table code of business 2 can only ever create an order for business 2
 const made=await call(api(on.q)+'/orders','POST',submitBody(on));assert.equal(made.status,201);
 assert.equal(await db.prepare('SELECT business_id FROM commerce_orders').first('business_id'),on.b);assert.equal(await db.prepare('SELECT COUNT(*) n FROM commerce_orders WHERE business_id=?').bind(off.b).first('n'),0);
 // the merchant disables the code between review and submission: the order is refused, and the page is gone
 const q2=await call(api(on.q2)+'/quote','POST',{version:1,lines:lines(on.e),mode:'collection'});assert.equal(q2.status,200);
 await db.prepare("UPDATE qr_destinations SET status='disabled',revision=revision+1 WHERE id=?").bind(on.q2).run();
 assert.equal((await call(api(on.q2)+'/orders','POST',submitBody(on,{request_token:'8'.repeat(64)}))).status,404);assert.equal((await call('/q/'+on.q2+'/checkout')).status,404);
 // withdrawal, suspension and switching collection off each stop new table orders; existing orders stay readable by their key
 const kept=await db.prepare('SELECT id FROM commerce_orders').first('id');
 await db.prepare("UPDATE catalogues SET status='draft' WHERE id=?").bind(on.k).run();
 assert.equal((await call(api(on.q)+'/orders','POST',submitBody(on,{request_token:'9'.repeat(64)}))).status,404);
 assert.equal((await call('/api/v1/public/orders/'+kept,'GET',undefined,'7'.repeat(64))).status,200,'tracking survives withdrawal');
 await db.prepare("UPDATE catalogues SET status='published' WHERE id=?").bind(on.k).run();
 await db.prepare('UPDATE pcom_profiles SET publication=0,orders=0 WHERE business_id=?').bind(on.b).run();
 assert.equal((await call(api(on.q)+'/quote','POST',{version:1,lines:lines(on.e),mode:'collection'})).status,404);
 await db.prepare('UPDATE pcom_profiles SET publication=1,orders=1 WHERE business_id=?').bind(on.b).run();
 await db.prepare('UPDATE pcom_checkout_settings SET collection=0 WHERE business_id=?').bind(on.b).run();
 assert.notEqual((await call(api(on.q)+'/quote','POST',{version:1,lines:lines(on.e),mode:'collection'})).status,200);
 assert.ok(!(await (await call('/q/'+on.q)).text()).includes('data-basket-endpoint'));
});

test('the owner opt-in is a revision-checked boolean in the private draft design; anything else is refused',async t=>{
 const f=await makeFixture(t,'table_order_design'),J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
 const ok=async(p,m,d,tk,s=200)=>{const r=await J(await f.call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));return r.body;};
 const cred={email:'table-design@example.invalid',password:'synthetic-table-pass'};
 const reg=await ok('/api/v1/pcom/register','POST',{account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',business_name:'Design Cafe',request_key:'d'.repeat(32),...cred},undefined,201);
 const tk=(await ok('/api/v1/auth/login','POST',cred)).access_token,b=reg.profile.id,cat=(await ok('/api/v1/businesses/'+b+'/catalogues','POST',{name:'Menu'},tk,201)).id,cp='/api/v1/businesses/'+b+'/catalogues/'+cat;
 const base={logo:null,cover:null,gallery:[],updates:[]},rev=async()=>(await ok(cp,'GET',undefined,tk)).revision;
 assert.equal((await J(await f.call(cp+'/business-link','PUT',{expected_revision:await rev(),business_link:{...base,table_ordering:'yes'}},tk))).status,400);
 assert.equal((await J(await f.call(cp+'/business-link','PUT',{expected_revision:await rev(),business_link:{...base,table_ordering:true,extra:1}},tk))).status,400);
 assert.equal((await J(await f.call(cp+'/business-link','PUT',{expected_revision:999,business_link:{...base,table_ordering:true}},tk))).status,409,'stale revision');
 const on=await ok(cp+'/business-link','PUT',{expected_revision:await rev(),business_link:{...base,table_ordering:true}},tk);assert.equal(on.draft.storefront.business_link.table_ordering,true);
 const off=await ok(cp+'/business-link','PUT',{expected_revision:await rev(),business_link:{...base,table_ordering:false}},tk);assert.equal(off.draft.storefront.business_link.table_ordering,undefined,'false is stored as absent: off by default');
 assert.equal((await J(await f.call(cp+'/business-link','PUT',{expected_revision:await rev(),business_link:{...base,table_ordering:true}}))).status,401,'anonymous cannot change it');
});
