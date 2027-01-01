// TCDC-MVP-FINAL-01..04: verification, hours, reports, cases, receipts, announcements, admin overview.
// Real Worker route table and D1 (Miniflare); synthetic data only. Not a browser or hosted acceptance.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,createHmac,randomBytes,scryptSync} from 'node:crypto';
import {approveStatement} from './approval-fixture.mjs';
import {makeFixture,ids,sha,id} from './attendance-fixture.mjs';
import {loginInstitutional,activateNamedAuthority} from './institutional-mfa-d1.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
function totp(seed,n){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const m=createHmac('sha1',seed).update(b).digest();return String((m.readUInt32BE(m[19]&15)&0x7fffffff)%1000000).padStart(6,'0');}
async function world(t,name){
  const key=randomBytes(32),f=await makeFixture(t,name,{custody:key}),call=f.call,ts=f.ts;
  const go=async(p,m,d,tk)=>J(await call(p,m,d,tk)),ok=async(p,m,d,tk,s=200)=>{const r=await go(p,m,d,tk);assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));return r.body;};
  const bad=async(p,m,d,tk,s,code)=>{const r=await go(p,m,d,tk);assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));if(code)assert.equal(r.body.error,code);return r.body;};
  const mkOp=async(n,role='operator')=>{
    const password='synthetic-operator-pass',salt=randomBytes(16),ph=salt.toString('hex')+':'+scryptSync(password,salt,32,{N:16384,r:8,p:1}).toString('hex'),seed=randomBytes(20),op=id(9000+n),email='op'+n+'@example.invalid';
    const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+op));
    const sealed=Buffer.concat([Buffer.from([1]),nonce,c.update(seed),c.final(),c.getAuthTag()]);
    await f.db.batch([f.db.prepare("INSERT INTO institutional_accounts VALUES (?,?,?,?,'pending_mfa',?,NULL,NULL,1,?)").bind(op,email,role,role,ph,ts),f.db.prepare("INSERT INTO institutional_mfa_factors VALUES (?,'confirmed',?,NULL,NULL,?,0)").bind(op,Array.from(sealed),ts)]);
    return (await loginInstitutional(f.db,key,email,password,totp(seed,Math.floor(Date.now()/30000)),'fixture'+n)).access_token;
  };
  const opTok=await mkOp(1);await activateNamedAuthority(f.db,key,opTok);
  // two profiles so business A/B exist as commerce profiles; both published (fixture catalogues)
  for(const b of [ids.bizA,ids.bizB])await f.db.prepare("INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision) VALUES (?,'individual','personal','home','products','UG',1)").bind(b).run();
  const entry=id(500);await f.db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(entry,ids.bizA,ids.catA).run();
  let n=2000;
  const order=async(o={})=>{const oid=id(++n),secret=(o.secret??oid.repeat(2)).slice(0,64),b=o.business??ids.bizA,cat=b===ids.bizA?ids.catA:ids.catB,br=b===ids.bizA?ids.brA1:ids.brB;
    const est={totals:[{currency:'UGX',amount_minor:o.total??30000,minor_unit_digits:0}],lines:[{name:'Coffee',quantity:2,subtotal_minor:o.total??30000,currency:'UGX'}]};
    await f.db.prepare("INSERT INTO commerce_orders VALUES (?,?,?,?,'store',?,1,?,?,?,'ctx',?,1,?,?)").bind(oid,b,cat,br,cat,sha(secret),sha(oid),JSON.stringify(est),o.state??'fulfilled',ts,ts).run();return {id:oid,secret};};
  return {f,call,go,ok,bad,key,opTok,mkOp,order,entry};
}
const A=ids.bizA,B=ids.bizB,own=tok=>tok;

test('business hours: owner writes, revision-checked, validated; other tenant and staff denied',async t=>{
  const w=await world(t,'ts-hours'),{ok,bad}=w,base='/api/v1/businesses/'+A+'/pcom/hours';
  const {tok}=await import('./attendance-fixture.mjs');
  const days=Array.from({length:7},(_,d)=>d===6?{day:6,closed:true}:{day:d,closed:false,open:'08:00',close:'18:00'});
  assert.equal((await ok(base,'GET',undefined,tok.ownerA)).days,null);
  assert.equal((await ok(base,'PUT',{expected_revision:0,days},tok.ownerA)).revision,1);
  await bad(base,'PUT',{expected_revision:0,days},tok.ownerA,409,'hours_stale');
  assert.equal((await ok(base,'PUT',{expected_revision:1,days:days.map(x=>x.day===0?{day:0,closed:true}:x)},tok.ownerA)).revision,2);
  await bad(base,'PUT',{expected_revision:2,days:days.map(x=>x.day===1?{...x,open:'19:00'}:x)},tok.ownerA,400,'invalid_hours');
  await bad(base,'PUT',{expected_revision:2,days:days.slice(0,6)},tok.ownerA,400,'invalid_hours');
  await bad(base,'PUT',{expected_revision:2,days},tok.ownerB,404);
  await bad(base,'GET',undefined,tok.ownerB,404);
  await bad(base,'PUT',{expected_revision:2,days},tok.staffA,404);
  assert.equal(await w.f.count("SELECT COUNT(*) n FROM identity_audit WHERE action='business.hours.update'"),2);
});

test('reports: public, rate limited, published targets only, admin decides with named MFA scope',async t=>{
  const w=await world(t,'ts-reports'),{ok,bad,opTok}=w;
  const {tok}=await import('./attendance-fixture.mjs');
  const r=await ok('/api/v1/public/reports','POST',{business_id:A,reason:'fraud',detail:'Synthetic report'},undefined,201);
  assert.equal(r.status,'received');
  await ok('/api/v1/public/reports','POST',{business_id:A,entry_id:w.entry,reason:'misleading'},undefined,201);
  await bad('/api/v1/public/reports','POST',{business_id:A,entry_id:id(999),reason:'misleading'},undefined,409,'report_unavailable');
  await bad('/api/v1/public/reports','POST',{business_id:id(777),reason:'fraud'},undefined,409,'report_unavailable');
  await bad('/api/v1/public/reports','POST',{business_id:A,reason:'spam'},undefined,400,'invalid_report');
  await bad('/api/v1/public/reports','POST',{business_id:A,reason:'fraud',reporter_email:'x'},undefined,400);
  await bad('/api/v1/platform/reports','GET',undefined,tok.ownerA,401);
  const list=await ok('/api/v1/platform/reports','GET',undefined,opTok);
  assert.equal(list.open,2);assert.equal(list.items.length,2);
  const first=list.items.find(x=>x.target==='business');
  await bad('/api/v1/platform/reports/'+first.id,'POST',{decision:'actioned',expected_revision:1,reason:'x'},tok.ownerA,401);
  const done=await ok('/api/v1/platform/reports/'+first.id,'POST',{decision:'actioned',expected_revision:1,reason:'Reviewed'},opTok);
  assert.equal(done.status,'actioned');
  await bad('/api/v1/platform/reports/'+first.id,'POST',{decision:'dismissed',expected_revision:1,reason:'again'},opTok,409,'report_stale');
  assert.equal((await ok('/api/v1/platform/reports','GET',undefined,opTok)).open,1);
  // rate limit: bucket is per trusted origin
  let limited=0;for(let i=0;i<12;i++){const x=await w.go('/api/v1/public/reports','POST',{business_id:A,reason:'other'});if(x.status===429)limited++;}
  assert.ok(limited>=1,'public report writes are rate limited');
});

test('verification badge is administrator-only, revision-checked, audited and independent of publication',async t=>{
  const w=await world(t,'ts-verify'),{ok,bad,opTok}=w;
  const {tok}=await import('./attendance-fixture.mjs');
  const url='/api/v1/platform/verification/'+A;
  await bad(url,'POST',{status:'verified',expected_revision:0,reason:'Docs seen'},tok.ownerA,401);
  const pubBefore=await w.f.db.prepare('SELECT publication FROM pcom_profiles WHERE business_id=?').bind(A).first('publication');
  const v=await ok(url,'POST',{status:'verified',expected_revision:0,reason:'Synthetic documents checked'},opTok);
  assert.deepEqual([v.status,v.revision,v.publication_effect],['verified',1,'none']);
  assert.equal(await w.f.db.prepare('SELECT publication FROM pcom_profiles WHERE business_id=?').bind(A).first('publication'),pubBefore,'verification never changes publication');
  await bad(url,'POST',{status:'verified',expected_revision:0,reason:'replay'},opTok,409,'verification_stale');
  assert.equal((await ok('/api/v1/businesses/'+A+'/pcom/hours','GET',undefined,tok.ownerA)).verified,true);
  assert.equal((await ok(url,'POST',{status:'revoked',expected_revision:1,reason:'Evidence withdrawn'},opTok)).status,'revoked');
  assert.equal((await ok('/api/v1/businesses/'+A+'/pcom/hours','GET',undefined,tok.ownerA)).verified,false);
  assert.equal(await w.f.count("SELECT COUNT(*) n FROM business_verification_events WHERE business_id=?",A),2);
  assert.equal(await w.f.count("SELECT COUNT(*) n FROM platform_events WHERE action LIKE 'verification.%'"),2);
  await assert.rejects(w.f.db.prepare('DELETE FROM business_verification_events').run(),/immutable/);
  await bad('/api/v1/platform/verification/'+id(4242),'POST',{status:'verified',expected_revision:0,reason:'none'},opTok,409,'verification_stale');
  // an auditor cannot grant
  const aud=await w.mkOp(2,'auditor');await bad(url,'POST',{status:'verified',expected_revision:2,reason:'try'},aud,403);
});

test('cases: guest proves ownership, merchant responds, admin resolves; no cross-tenant or cross-order access',async t=>{
  const w=await world(t,'ts-cases'),{ok,bad,opTok}=w;
  const {tok}=await import('./attendance-fixture.mjs');
  const o=await w.order({state:'fulfilled'}),other=await w.order({business:B}),bk=await w.f.booking();
  const open=await ok('/api/v1/public/disputes','POST',{kind:'order',subject_id:o.id,reason:'missing_items',detail:'One item was missing',tracking_key:o.secret},undefined,201);
  assert.match(open.case_key,/^[a-f0-9]{64}$/);assert.match(open.notice,/does not guarantee a refund/);
  // wrong key, other order's key, duplicate, bad reason
  await bad('/api/v1/public/disputes','POST',{kind:'order',subject_id:o.id,reason:'quality',detail:'x',tracking_key:other.secret},undefined,404);
  await bad('/api/v1/public/disputes','POST',{kind:'order',subject_id:o.id,reason:'quality',detail:'x',tracking_key:o.secret},undefined,409,'dispute_exists');
  await bad('/api/v1/public/disputes','POST',{kind:'order',subject_id:other.id,reason:'bogus',detail:'x',tracking_key:other.secret},undefined,400,'invalid_dispute');
  const bcase=await ok('/api/v1/public/disputes','POST',{kind:'booking',subject_id:bk.id,reason:'service_not_provided',detail:'Nobody came',tracking_key:bk.secret},undefined,201);
  // customer read needs the case key only
  const view=await ok('/api/v1/public/disputes/'+open.id,'GET',undefined,open.case_key);
  assert.equal(view.status,'open');assert.equal(view.events.length,1);assert.equal(JSON.stringify(view).includes('key_hash'),false);
  await bad('/api/v1/public/disputes/'+open.id,'GET',undefined,bcase.case_key,404);
  await bad('/api/v1/public/disputes/'+open.id,'GET',undefined,undefined,404);
  // merchant: own tenant only
  const list=await ok('/api/v1/businesses/'+A+'/disputes','GET',undefined,tok.ownerA);assert.equal(list.needs_response,2);
  await bad('/api/v1/businesses/'+A+'/disputes','GET',undefined,tok.ownerB,404);
  await bad('/api/v1/businesses/'+B+'/disputes/'+open.id,'GET',undefined,tok.ownerB,404);
  await bad('/api/v1/businesses/'+A+'/disputes','GET',undefined,tok.staffA,404);
  const resp=await ok('/api/v1/businesses/'+A+'/disputes/'+open.id+'/respond','POST',{body:'We will send the missing item',expected_revision:1},tok.managerA);
  assert.equal(resp.status,'merchant_responded');
  await bad('/api/v1/businesses/'+B+'/disputes/'+open.id+'/respond','POST',{body:'hijack',expected_revision:2},tok.ownerB,404);
  await bad('/api/v1/businesses/'+A+'/disputes/'+open.id+'/respond','POST',{body:'stale',expected_revision:1},tok.ownerA,409,'dispute_stale');
  // customer escalates; admin reviews and resolves
  const esc=await ok('/api/v1/public/disputes/'+open.id,'POST',{action:'escalate',expected_revision:2},open.case_key);
  assert.equal(esc.status,'escalated');
  await bad('/api/v1/public/disputes/'+open.id,'POST',{action:'escalate',expected_revision:3},open.case_key,409,'dispute_stale');
  await bad('/api/v1/platform/disputes','GET',undefined,tok.ownerA,401);
  const adm=await ok('/api/v1/platform/disputes','GET',undefined,opTok);assert.equal(adm.escalated,1);assert.equal(adm.items[0].status,'escalated');
  const detail=await ok('/api/v1/platform/disputes/'+open.id,'GET',undefined,opTok);assert.equal(detail.events.map(e=>e.actor).join(),'customer,merchant,customer');
  const res=await ok('/api/v1/platform/disputes/'+open.id,'POST',{action:'resolve',body:'Item re-sent; case closed with outcome recorded',expected_revision:detail.revision},opTok);
  assert.equal(res.status,'resolved');
  await bad('/api/v1/platform/disputes/'+open.id,'POST',{action:'resolve',body:'again',expected_revision:res.revision},opTok,409,'dispute_stale');
  assert.equal((await ok('/api/v1/public/disputes/'+open.id,'GET',undefined,open.case_key)).status,'resolved');
  await assert.rejects(w.f.db.prepare('UPDATE dispute_events SET body=?').bind('x').run(),/immutable/);
  assert.equal(await w.f.count("SELECT COUNT(*) n FROM identity_audit WHERE action='dispute.respond'"),1);
});

test('receipt: derived from the immutable snapshot, never claims verified payment, guest key required',async t=>{
  const w=await world(t,'ts-receipt'),{ok,bad}=w;
  const o=await w.order({total:45000}),other=await w.order({total:1000});
  const r=await ok('/api/v1/public/orders/'+o.id+'/receipt','GET',undefined,o.secret);
  assert.equal(r.reference,'TCDC-'+o.id.slice(0,8).toUpperCase());assert.equal(r.total_minor,45000);assert.equal(r.currency,'UGX');
  assert.equal(r.completed,true);assert.equal(r.payment.status,'none_recorded');assert.equal(r.payment.verification,'not_independently_verified');
  assert.equal(JSON.stringify(r).toLowerCase().includes('"verified"'),false);
  assert.equal(r.lines[0].name,'Coffee');
  await w.f.db.prepare("INSERT INTO order_finance_events VALUES (?,?,?,?,'offline_receipt',45000,'UGX',?,?,?)").bind(id(8001),A,o.id,ids.ownerA,'k'.repeat(32),'f',w.f.ts).run();
  const r2=await ok('/api/v1/public/orders/'+o.id+'/receipt','GET',undefined,o.secret);
  assert.equal(r2.payment.status,'merchant_reported');assert.equal(r2.payment.reported_received_minor,45000);assert.equal(r2.payment.verification,'not_independently_verified');
  await bad('/api/v1/public/orders/'+o.id+'/receipt','GET',undefined,other.secret,404);
  await bad('/api/v1/public/orders/'+o.id+'/receipt','GET',undefined,undefined,404);
  // delivery checkout adds the fee on top of the merchandise subtotal
  await w.f.db.prepare("INSERT INTO pcom_checkout_orders VALUES (?,?,1,'delivery','cash_on_delivery','UGX',?, 'n','p','Somewhere',?)").bind(A,o.id,50000,w.f.ts).run();
  const r3=await ok('/api/v1/public/orders/'+o.id+'/receipt','GET',undefined,o.secret);
  assert.deepEqual([r3.merchandise_subtotal_minor,r3.delivery_fee_minor,r3.total_minor,r3.fulfilment_mode],[45000,5000,50000,'delivery']);
});

test('announcements: operator publishes by audience; merchants and customers see only their audience; history immutable',async t=>{
  const w=await world(t,'ts-ann'),{ok,bad,opTok}=w;
  const {tok}=await import('./attendance-fixture.mjs');
  await bad('/api/v1/platform/announcements','POST',{audience:'all',title:'Hi',body:'x'},tok.ownerA,401);
  const mk=async(audience,title)=>ok('/api/v1/platform/announcements','POST',{audience,title,body:'Plain text only <b>x</b>'},opTok,201);
  const all=await mk('all','Maintenance'),biz=await mk('businesses','Merchants only'),cus=await mk('customers','Customers only');
  assert.equal((await ok('/api/v1/public/announcements','GET')).items.length,0,'drafts are never public');
  for(const a of [all,biz,cus])await ok('/api/v1/platform/announcements/'+a.id,'POST',{action:'publish',expected_revision:1},opTok);
  await bad('/api/v1/platform/announcements/'+all.id,'POST',{action:'publish',expected_revision:2},opTok,409,'announcement_stale');
  assert.deepEqual((await ok('/api/v1/public/announcements','GET')).items.map(x=>x.title).sort(),['Customers only','Maintenance']);
  assert.deepEqual((await ok('/api/v1/businesses/'+A+'/announcements','GET',undefined,tok.ownerA)).items.map(x=>x.title).sort(),['Maintenance','Merchants only']);
  await bad('/api/v1/businesses/'+A+'/announcements','GET',undefined,tok.ownerB,404);
  await ok('/api/v1/platform/announcements/'+all.id,'POST',{action:'withdraw',expected_revision:2},opTok);
  assert.deepEqual((await ok('/api/v1/public/announcements','GET')).items.map(x=>x.title),['Customers only']);
  assert.equal((await ok('/api/v1/platform/announcements','GET',undefined,opTok)).items.length,3);
  await assert.rejects(w.f.db.prepare('DELETE FROM platform_announcement_events').run(),/immutable/);
  const aud=await w.mkOp(3,'auditor');
  await bad('/api/v1/platform/announcements','POST',{audience:'all',title:'Nope',body:'x'},aud,403);
  assert.equal((await ok('/api/v1/platform/announcements','GET',undefined,aud)).items.length,3,'auditors may read');
});

test('admin overview reports measured counts and runtime evidence, not fixed values',async t=>{
  const w=await world(t,'ts-overview'),{ok,bad,opTok}=w;
  const {tok}=await import('./attendance-fixture.mjs');
  await bad('/api/v1/platform/trust-overview','GET',undefined,tok.ownerA,401);
  const o=await ok('/api/v1/platform/trust-overview','GET',undefined,opTok);
  assert.equal(o.counts.businesses,2);assert.equal(o.counts.open_reports,0);assert.equal(o.counts.unresolved_disputes,0);
  assert.ok(o.health.every(h=>h.evidence&&h.status));assert.equal(o.health.find(h=>h.key==='database').latency_ms>=0,true);
  assert.equal(o.health.find(h=>h.key==='media_storage').status,'not_measured');
  assert.equal(o.health.find(h=>h.key==='schema').status,'current');
  await w.ok('/api/v1/public/reports','POST',{business_id:A,reason:'fraud'},undefined,201);
  await w.f.db.prepare("INSERT INTO platform_controls VALUES (1,0,0,0) ON CONFLICT(id) DO UPDATE SET orders_paused=1").run().catch(()=>{});
  const o2=await ok('/api/v1/platform/trust-overview','GET',undefined,opTok);
  assert.equal(o2.counts.open_reports,1);
  const biz=await ok('/api/v1/platform/trust-businesses','GET',undefined,opTok);
  assert.equal(biz.items.length,2);assert.equal(biz.items.find(b=>b.id===A).open_reports,1);assert.equal(biz.items.find(b=>b.id===A).verification,'not_verified');
});

test('storefront shows an administrator badge and hours as escaped text, plus a report link; help page is served',async t=>{
  const w=await world(t,'ts-store'),{ok,opTok}=w;
  const {tok}=await import('./attendance-fixture.mjs');
  const snap={id:ids.catA,name:'Menu',version:1,entries:[{id:w.entry,kind:'product',name:'Item',details:{price:{currency:'UGX',amount_minor:1000}}}]};
  await w.f.db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1 WHERE business_id=?').bind(A).run();
  await approveStatement(w.f.db,A).run();
  await w.f.db.prepare('INSERT INTO catalogue_versions VALUES (?,?,1,?,?,?)').bind(A,ids.catA,JSON.stringify(snap),w.f.ts,ids.ownerA).run();
  const page=async()=>{const r=await w.call('/store/'+ids.catA);assert.equal(r.status,200);return r.text();};
  let html=await page();
  assert.equal(html.includes('Verified by Tentaship'),false,'no badge by default');assert.equal(html.includes('/help?business='+A),true);
  const days=Array.from({length:7},(_,d)=>({day:d,closed:d===6,...(d===6?{}:{open:'08:00',close:'18:00'})}));
  await ok('/api/v1/businesses/'+A+'/pcom/hours','PUT',{expected_revision:0,days},tok.ownerA);
  await ok('/api/v1/platform/verification/'+A,'POST',{status:'verified',expected_revision:0,reason:'Synthetic check'},opTok);
  html=await page();
  assert.equal(html.includes('Verified by Tentaship'),true);assert.match(html,/Monday: 08:00 – 18:00/);assert.match(html,/Sunday: Closed/);
  await ok('/api/v1/platform/verification/'+A,'POST',{status:'revoked',expected_revision:1,reason:'Withdrawn'},opTok);
  assert.equal((await page()).includes('Verified by Tentaship'),false,'revocation removes the badge at once');
  const help=await w.call('/help');assert.equal(help.status,200);const hh=await help.text();const hhText=hh.replace(/<[^>]+>/g,'');assert.match(hhText,/Policy pack v1\.0\. Owner-approved for activation/);assert.match(hh,/does not guarantee refunds/);
  assert.equal((await w.call('/assets/help.js')).status,200);
});
