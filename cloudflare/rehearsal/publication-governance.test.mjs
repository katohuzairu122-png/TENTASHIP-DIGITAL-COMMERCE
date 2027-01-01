// TCDC-UAT-01/02: publication approval policy, product lifecycle, sold-out enforcement and atomic menu updates.
// Real Worker route table and D1 (Miniflare); synthetic data only. Not a browser or hosted acceptance.
import {test} from 'node:test';
import {approve} from './approval-fixture.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCipheriv,createHmac,randomBytes,scryptSync} from 'node:crypto';
import {makeFixture,ids} from './attendance-fixture.mjs';
import {loginInstitutional,activateNamedAuthority,changeNamedPlatform} from './institutional-mfa-d1.mjs';
import {Miniflare} from 'miniflare';
import {createMediaReader} from './r2-media-d1.mjs';
import {listReviews,decideReview,readReview} from './publication-governance-d1.mjs';
const png=readFileSync(new URL('../../scripts/r02/images/cappuccino.png',import.meta.url)).toString('base64');
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const hex=n=>n.toString(16).padStart(32,'0');
function totp(seed,n){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const m=createHmac('sha1',seed).update(b).digest();return String((m.readUInt32BE(m[19]&15)&0x7fffffff)%1000000).padStart(6,'0');}
async function world(t,name,media=false){
  const key=randomBytes(32);let reader=null;const r2=media?new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',r2Buckets:{M:name+'-r2'}}):null;if(r2)t.after(()=>r2.dispose());
  const f=await makeFixture(t,name,{custody:key,...(media?{loadMedia:(...x)=>reader(...x)}:{})}),call=f.call;if(media)reader=createMediaReader(f.db,await r2.getR2Bucket('M'),'7'.repeat(32));
  const ok=async(p,m,d,tk,s=200)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));return r.body;};
  const bad=async(p,m,d,tk,s,code)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));if(code)assert.equal(r.body.error,code);return r.body;};
  // Named operator with a confirmed TOTP factor, then one-way authority activation (same path as the institutional console).
  const ts=Math.floor(Date.now()/1000),password='synthetic-operator-pass',salt=randomBytes(16),ph=salt.toString('hex')+':'+scryptSync(password,salt,32,{N:16384,r:8,p:1}).toString('hex'),seed=randomBytes(20),op=hex(9001);
  const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+op));
  const sealed=Buffer.concat([Buffer.from([1]),nonce,c.update(seed),c.final(),c.getAuthTag()]);
  await f.db.batch([f.db.prepare("INSERT INTO institutional_accounts VALUES (?,?,?,?,'pending_mfa',?,NULL,NULL,1,?)").bind(op,'operator@example.invalid','operator','operator',ph,ts),f.db.prepare("INSERT INTO institutional_mfa_factors VALUES (?,'confirmed',?,NULL,NULL,?,0)").bind(op,Array.from(sealed),ts)]);
  const opTok=(await loginInstitutional(f.db,key,'operator@example.invalid',password,totp(seed,Math.floor(Date.now()/30000)),'fixture')).access_token;
  await activateNamedAuthority(f.db,key,opTok);
  const cred={email:'gov-merchant@example.invalid',password:'synthetic-gov-pass'};
  const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
  const reg=await ok('/api/v1/pcom/register','POST',{...base,business_name:'Alpha Cafe',request_key:'a'.repeat(32),...cred},undefined,201);
  const {access_token:tk}=await ok('/api/v1/auth/login','POST',cred);
  const mk=async(name,k)=>(await ok('/api/v1/pcom/profiles','POST',{...base,business_name:name,request_key:k.repeat(32)},tk,201)).id;
  const A=reg.profile.id,B=await mk('Beta Cafe','b'),C=await mk('Gamma Cafe','c');
  return {f,call,ok,bad,key,opTok,tk,A,B,C};
}
async function menu(w,b,names=['Tea']){
  const {ok,tk}=w,biz='/api/v1/businesses/'+b;
  const cat=(await ok(biz+'/catalogues','POST',{name:'Our menu'},tk,201)).id,cp=biz+'/catalogues/'+cat,rev=async()=>(await ok(cp,'GET',undefined,tk)).revision,es=[];
  for(const n of names){const e=(await ok(cp+'/entries','POST',{name:n,kind:'product'},tk,201)).id;
    await ok(cp+'/entries/'+e+'/details','PUT',{expected_revision:await rev(),details:{description:n,specifications:{Availability:'In stock'},price:{currency:'KWD',amount_minor:1500}}},tk);es.push(e);}
  return {biz,cat,cp,rev,es};
}
const status=(w,b)=>w.ok('/api/v1/businesses/'+b+'/pcom/publication','GET',undefined,w.tk);
const submit=(w,b,body,s=201)=>w.ok('/api/v1/businesses/'+b+'/pcom/publication/reviews','POST',body,w.tk,s);
const decide=(w,id,decision,revision,reason='Synthetic review')=>decideReview(w.f.db,w.key,w.opTok,id,{decision,expected_revision:revision,reason});
const key=c=>c.repeat(32);

test('three independent businesses: each needs its own first-business and first-menu approval; routine work never does',async t=>{
  const w=await world(t,'gov-gates'),{ok,bad,tk,A,B,C,f}=w;
  const list=await ok('/api/v1/pcom/profiles','GET',undefined,tk);
  assert.deepEqual(list.items.map(i=>i.publication_status).sort(),['draft','draft','draft']);
  const a=await menu(w,A),b=await menu(w,B,['Coffee']);
  // Private preparation is allowed; publication is not until both gates open.
  await bad(a.cp+'/publish','POST',{expected_revision:await a.rev()},tk,409,'publication_unavailable');
  let s=await status(w,A);assert.equal(s.business,'not_submitted');assert.equal(s.menu,'locked');assert.equal(s.can_publish,false);
  await bad('/api/v1/businesses/'+A+'/pcom/publication/reviews','POST',{kind:'first_menu',catalogue_id:a.cat,request_key:key('1')},tk,409,'review_not_required');
  await bad('/api/v1/businesses/'+A+'/pcom/publication/reviews','POST',{kind:'category_change',requested_activity:'services',request_key:key('2')},tk,409,'business_review_first');
  // Submit, duplicate and idempotent replay.
  const r1=await submit(w,A,{kind:'first_business',request_key:key('3')});assert.equal(r1.status,'pending');
  assert.equal((await submit(w,A,{kind:'first_business',request_key:key('3')},201)).created,false,'exact replay returns the same review');
  await bad('/api/v1/businesses/'+A+'/pcom/publication/reviews','POST',{kind:'first_business',request_key:key('4')},tk,409,'review_already_pending');
  assert.equal((await ok('/api/v1/pcom/profiles','GET',undefined,tk)).items.find(i=>i.id===A).publication_status,'under_review');
  assert.equal((await listReviews(f.db,w.key,w.opTok)).counts.pending,1);
  // Stale revision and wrong tenant ids fail; B is untouched by A's approval.
  await assert.rejects(decide(w,r1.id,'approve',9),/stale_review/);
  await assert.rejects(decideReview(f.db,w.key,'x'.repeat(43),r1.id,{decision:'approve',expected_revision:1,reason:'No session'}));
  assert.equal((await decide(w,r1.id,'approve',1)).status,'approved');
  await assert.rejects(decide(w,r1.id,'approve',2),/stale_review/,'decision is final');
  s=await status(w,A);assert.equal(s.business,'approved');assert.equal(s.menu,'not_submitted');assert.equal(s.can_publish,false,'menu gate still closed');
  await bad(a.cp+'/publish','POST',{expected_revision:await a.rev()},tk,409,'publication_approval_required');
  assert.equal((await status(w,B)).business,'not_submitted','approving one business does not approve another');
  await bad(b.cp+'/publish','POST',{expected_revision:await b.rev()},tk,409,'publication_unavailable');
  // First complete menu: corrections, resubmission, approval.
  const m1=await submit(w,A,{kind:'first_menu',catalogue_id:a.cat,request_key:key('5')});
  await decide(w,m1.id,'corrections',1,'Add a clearer item description');
  s=await status(w,A);assert.equal(s.menu,'corrections');assert.equal(s.headline,'corrections');assert.match(JSON.stringify(s.reviews),/clearer item description/);
  const m2=await submit(w,A,{kind:'first_menu',catalogue_id:a.cat,request_key:key('6')});
  await decide(w,m2.id,'approve',1);
  s=await status(w,A);assert.equal(s.menu,'approved');assert.equal(s.can_publish,true);
  assert.equal((await ok(a.cp+'/publish','POST',{expected_revision:await a.rev()},tk)).status,'published');
  // Routine work after approval needs no review at all: edit price, add a product, update the live menu atomically.
  const v1=(await f.db.prepare('SELECT public_version v FROM catalogues WHERE id=?').bind(a.cat).first()).v;
  const e2=(await ok(a.cp+'/entries','POST',{name:'Cake',kind:'product'},tk,201)).id;
  await ok(a.cp+'/entries/'+e2+'/details','PUT',{expected_revision:await a.rev(),details:{description:'Cake',price:{currency:'KWD',amount_minor:2500}}},tk);
  const up=await ok(a.cp+'/publish','POST',{expected_revision:await a.rev()},tk);
  assert.equal(up.status,'published');assert.equal(up.public_version,v1+1,'republish is a new immutable version, never a withdrawal');
  assert.equal(JSON.parse((await f.db.prepare('SELECT v.snapshot s FROM catalogue_versions v JOIN catalogues c ON c.id=v.catalogue_id AND c.public_version=v.version WHERE c.id=?').bind(a.cat).first()).s).entries.length,2);
  assert.equal(await f.count("SELECT COUNT(*) n FROM publication_reviews WHERE business_id=?",A),3,'no review created by routine updates');
  // Business C never submitted anything and cannot publish.
  const c=await menu(w,C);await bad(c.cp+'/publish','POST',{expected_revision:await c.rev()},tk,409,'publication_unavailable');
  assert.equal((await ok('/api/v1/pcom/profiles','GET',undefined,tk)).items.find(i=>i.id===A).publication_status,'published');
  // Append-only history and immutable snapshots.
  await assert.rejects(f.db.prepare("UPDATE publication_reviews SET snapshot='{}' WHERE id=?").bind(r1.id).run(),/immutable review snapshot|decided review is final/);
  await assert.rejects(f.db.prepare("UPDATE publication_reviews SET decision_reason='x' WHERE id=?").bind(r1.id).run(),/decided review is final/);
  await assert.rejects(f.db.prepare("DELETE FROM publication_review_events").run(),/immutable review event/);
  const detail=await readReview(f.db,w.key,w.opTok,m2.id);assert.deepEqual(detail.events.map(e=>e.action),['submitted','approved']);assert.equal(detail.snapshot.menu.entries.length,1);
});

test('tenant isolation: other tenants and staff cannot read, submit or decide; merchants cannot call the review console',async t=>{
  const w=await world(t,'gov-iso'),{ok,bad,tk,A,f}=w;
  const r=await submit(w,A,{kind:'first_business',request_key:key('1')});
  // Seeded fixture owner of another business, and a manager of nothing relevant.
  await bad('/api/v1/businesses/'+A+'/pcom/publication','GET',undefined,'d'.repeat(43),409);
  await bad('/api/v1/businesses/'+A+'/pcom/publication/reviews','POST',{kind:'first_business',request_key:key('2')},'d'.repeat(43),409);
  await bad('/api/v1/platform/publication-reviews','GET',undefined,tk,401);
  await assert.rejects(decideReview(f.db,w.key,tk,r.id,{decision:'approve',expected_revision:1,reason:'Merchant token is not institutional'}));
  assert.equal((await status(w,A)).reviews.length,1);
  assert.equal(await f.count("SELECT COUNT(*) n FROM publication_reviews WHERE status='approved'"),0);
});

test('category change: not public until approved; incompatible products are archived atomically; suspension withdraws everything',async t=>{
  const w=await world(t,'gov-cat'),{ok,bad,tk,A,f}=w;
  const a=await menu(w,A,['Tea','Cake']);
  const fb=await submit(w,A,{kind:'first_business',request_key:key('1')});await decide(w,fb.id,'approve',1);
  const fm=await submit(w,A,{kind:'first_menu',catalogue_id:a.cat,request_key:key('2')});await decide(w,fm.id,'approve',1);
  await ok(a.cp+'/publish','POST',{expected_revision:await a.rev()},tk);
  const profile=async()=>ok('/api/v1/businesses/'+A+'/pcom','GET',undefined,tk);
  assert.equal((await profile()).classification.activity,'products');
  // The Worker never lets a merchant change the category directly.
  await bad('/api/v1/businesses/'+A+'/pcom','PUT',{legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'services',country:'UG',expected_revision:(await profile()).revision},tk,409);
  const cc=await submit(w,A,{kind:'category_change',requested_activity:'services',request_key:key('3')});
  let s=await status(w,A);assert.equal(s.category,'pending');assert.equal((await profile()).classification.activity,'products','category unchanged while pending');
  assert.equal((await ok(a.cp,'GET',undefined,tk)).status,'published','live menu untouched while pending');
  await decide(w,cc.id,'reject',1,'Category not supported');
  assert.equal((await profile()).classification.activity,'products');
  const cc2=await submit(w,A,{kind:'category_change',requested_activity:'services',request_key:key('4')});
  await decide(w,cc2.id,'approve',1);
  assert.equal((await profile()).classification.activity,'services');
  const cat=await ok(a.cp,'GET',undefined,tk);
  assert.deepEqual(cat.draft.entries.map(e=>e.state),['archived','archived'],'incompatible products archived, not deleted');
  assert.equal(cat.status,'draft','a live menu with no remaining eligible items is withdrawn');
  assert.equal(await f.count("SELECT COUNT(*) n FROM catalogue_entries WHERE business_id=?",A),2,'rows preserved');
  assert.equal(await f.count("SELECT COUNT(*) n FROM entry_lifecycle_events WHERE business_id=? AND cause='category_change'",A),2);
  assert.equal((await f.db.prepare('SELECT orders FROM pcom_profiles WHERE business_id=?').bind(A).first()).orders,0);
  // Suspension through the existing platform control withdraws the live menu path and blocks publication.
  const p=await f.db.prepare('SELECT revision FROM pcom_profiles WHERE business_id=?').bind(A).first();
  await changeNamedPlatform(f.db,w.key,w.opTok,'pcom',A,{contact_review:true,identity_review:true,eligibility_review:true,publication:false,orders:false,appointments:false,requests:false,expected_revision:p.revision,reason:'Synthetic suspension'});
  s=await status(w,A);assert.equal(s.business,'suspended');assert.equal(s.headline,'suspended');assert.equal(s.can_publish,false);
  const ec=(await ok(a.cp,'GET',undefined,tk));await bad(a.cp+'/publish','POST',{expected_revision:ec.revision},tk,409,'publication_unavailable');
});

test('product lifecycle: withdraw, restore, archive, duplicate with pictures, previews and sold-out enforcement',async t=>{
  const w=await world(t,'gov-life'),{ok,bad,tk,A,f}=w;
  const a=await menu(w,A,['Tea','Cake']),[tea,cake]=a.es;
  await f.db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1,requests=1 WHERE business_id=?').bind(A).run();await approve(f.db,A);
  await ok(a.cp+'/entries/'+tea+'/images','POST',{expected_revision:await a.rev(),alt:'Tea',base64:png},tk,201);
  await ok(a.cp+'/publish','POST',{expected_revision:await a.rev()},tk);
  const quote=async(entry,s=200)=>{const v=(await f.db.prepare('SELECT public_version v FROM catalogues WHERE id=?').bind(a.cat).first()).v;return w.call('/api/v1/public/commerce/store/'+a.cat+'/quote','POST',{version:v,lines:[{entry_id:entry,variant_sku:null,quantity:1}]}).then(async r=>{assert.equal(r.status,s,await r.clone().text());return r.json();});};
  await quote(tea);await quote(cake);
  // Withdraw one product: leaves the live menu immediately, orders refused, nothing deleted.
  const v0=(await f.db.prepare('SELECT public_version v FROM catalogues WHERE id=?').bind(a.cat).first()).v;
  const wd=await ok(a.cp+'/entries/'+cake+'/state','PUT',{state:'withdrawn',expected_revision:await a.rev()},tk);
  assert.equal(wd.state,'withdrawn');assert.equal(wd.public_version,v0+1);
  assert.equal(JSON.parse((await f.db.prepare('SELECT snapshot s FROM catalogue_versions WHERE catalogue_id=? AND version=?').bind(a.cat,wd.public_version).first()).s).entries.length,1);
  assert.equal((await quote(cake,400)).error,'unsupported_order_line');
  assert.equal(JSON.parse((await f.db.prepare('SELECT snapshot s FROM catalogue_versions WHERE catalogue_id=? AND version=?').bind(a.cat,v0).first()).s).entries.length,2,'old immutable version untouched');
  // Restoring requires an explicit republish (merchant-controlled addition).
  await ok(a.cp+'/entries/'+cake+'/state','PUT',{state:'active',expected_revision:await a.rev()},tk);
  assert.equal(JSON.parse((await f.db.prepare('SELECT snapshot s FROM catalogue_versions WHERE catalogue_id=? AND version=?').bind(a.cat,wd.public_version).first()).s).entries.length,1);
  const up=await ok(a.cp+'/publish','POST',{expected_revision:await a.rev()},tk);assert.equal(up.public_version,wd.public_version+1);
  assert.equal(JSON.parse((await f.db.prepare('SELECT snapshot s FROM catalogue_versions WHERE catalogue_id=? AND version=?').bind(a.cat,up.public_version).first()).s).entries.length,2);
  // Sold out blocks new purchases immediately (before any republish) on the estimate path.
  await ok(a.cp+'/entries/'+tea+'/details','PUT',{expected_revision:await a.rev(),details:{description:'Tea',specifications:{Availability:'Temporarily unavailable'},price:{currency:'KWD',amount_minor:1500},media:(JSON.parse((await f.db.prepare('SELECT details d FROM product_details WHERE entry_id=?').bind(tea).first()).d).media)}},tk);
  const so=await w.call('/api/v1/public/commerce/store/'+a.cat+'/quote','POST',{version:up.public_version,lines:[{entry_id:tea,variant_sku:null,quantity:1}]});
  assert.equal(so.status,409);assert.equal((await so.json()).error,'item_unavailable');
  assert.equal((await w.call('/api/v1/public/commerce/store/'+a.cat+'/quote','POST',{version:up.public_version,lines:[{entry_id:cake,variant_sku:null,quantity:1}]})).status,200,'other products stay orderable');
  // The product-reservation request path refuses a sold-out product too (and accepts one that is not sold out).
  const br=(await f.db.prepare('SELECT id FROM branches WHERE business_id=?').bind(A).first()).id;
  await ok('/api/v1/businesses/'+A+'/catalogues/'+a.cat+'/request-modes','PUT',{kind:'product',enabled:true},tk);
  const reserve=entry=>w.call('/api/v1/public/commerce/store/'+a.cat+'/requests','POST',{kind:'product',version:up.public_version,branch_id:br,request_token:'6'.repeat(64),details:{entry_id:entry,variant_sku:null,quantity:1}});
  const rs=await reserve(tea);assert.equal(rs.status,409);assert.equal((await rs.json()).error,'item_unavailable');
  assert.equal((await reserve(cake)).status,201,'a product that is not sold out can still be requested');
  // Archive keeps history; duplicate copies the document and its pictures but never stock or orders.
  const dup=await ok(a.cp+'/entries/'+tea+'/duplicate','POST',{expected_revision:await a.rev()},tk,201);
  assert.equal(dup.pictures_copied,1);assert.match(dup.name,/^Copy of Tea/);
  const detail=await ok(a.cp,'GET',undefined,tk),copy=detail.draft.entries.find(e=>e.id===dup.id),orig=detail.draft.entries.find(e=>e.id===tea);
  assert.notEqual(copy.details.media[0].url,orig.details.media[0].url);
  assert.equal(await f.count('SELECT COUNT(*) n FROM product_media_objects WHERE entry_id=?',dup.id),1);
  assert.equal(await f.count('SELECT COUNT(*) n FROM inventory_items WHERE entry_id=?',dup.id),0,'no stock copied');
  await ok(a.cp+'/entries/'+dup.id+'/state','PUT',{state:'archived',expected_revision:await a.rev()},tk);
  assert.equal((await ok(a.cp,'GET',undefined,tk)).draft.entries.find(e=>e.id===dup.id).state,'archived');
  // Previews use the real customer renderer over the draft and never include scripts supplied by merchants.
  await ok(a.cp+'/entries/'+cake+'/details','PUT',{expected_revision:await a.rev(),details:{description:'<script>alert(1)</script>',price:{currency:'KWD',amount_minor:2500}}},tk);
  const pv=await ok(a.cp+'/preview','GET',undefined,tk);assert.match(pv.html,/menu-card/);assert.doesNotMatch(pv.html,/<script>alert/);
  assert.match((await ok(a.cp+'/entries/'+cake+'/preview','GET',undefined,tk)).html,/Cake/);
  await bad(a.cp+'/entries/'+dup.id+'/preview','GET',undefined,tk,409,'review_unavailable');
  await bad(a.cp+'/preview','GET',undefined,'d'.repeat(43),409);
  await bad(a.cp+'/entries/'+tea+'/state','PUT',{state:'withdrawn',expected_revision:1},tk,409);
});

test('enforcement: legacy operator capability change is not an approval; the database blocks versions; a category change never carries approval over',async t=>{
  const w=await world(t,'gov-enforce'),{ok,bad,tk,A,C,f}=w;
  const c=await menu(w,C,['Tea']);
  // 1. Operator PUT cannot enable publication for an unreviewed business (named-MFA operator route).
  const rev=(await f.db.prepare('SELECT revision r FROM pcom_profiles WHERE business_id=?').bind(C).first()).r;
  await assert.rejects(changeNamedPlatform(f.db,w.key,w.opTok,'pcom',C,{expected_revision:rev,contact_review:true,identity_review:true,eligibility_review:true,publication:true,orders:false,appointments:false,requests:false,reason:'Synthetic bypass attempt'}),/review_required/);
  // 2. Even with the flag set by an engine that skips the application checks, the database refuses a new published version.
  await f.db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1 WHERE business_id=?').bind(C).run();
  await assert.rejects(f.db.prepare("INSERT INTO catalogue_versions VALUES (?,?,1,'{}',1,(SELECT user_id FROM memberships WHERE business_id=? LIMIT 1))").bind(C,c.cat,C).run(),/publication approval required/);
  await bad(c.cp+'/publish','POST',{expected_revision:await c.rev()},tk,409,'publication_approval_required');
  assert.equal(await f.count('SELECT COUNT(*) n FROM catalogue_versions WHERE business_id=?',C),0);
  // 3. Public routes stay closed for an unreviewed flagged business (default deny).
  assert.equal((await w.call('/store/'+c.cat)).status,404);
  // 4. A category that differs from the approved one is not covered by the earlier approval: no new version can be created.
  await approve(f.db,C);
  await ok(c.cp+'/publish','POST',{expected_revision:await c.rev()},tk);
  assert.equal((await w.call('/store/'+c.cat)).status,200);
  await f.db.prepare("UPDATE pcom_profiles SET activity='services' WHERE business_id=?").bind(C).run();
  await bad(c.cp+'/publish','POST',{expected_revision:await c.rev()},tk,409,'publication_approval_required');
});

test('R04: badge remains independent, status reaches merchant, stale application must be returned and resubmitted',async t=>{
  const w=await world(t,'gov-r04'),{ok,tk,A,B,f,opTok}=w;
  await ok('/api/v1/platform/verification/'+A,'POST',{status:'verified',expected_revision:0,reason:'Synthetic badge review'},opTok);
  let a=await status(w,A);assert.equal(a.verification_status,'verified');assert.equal(a.business,'not_submitted');assert.equal(a.can_publish,false);
  let list=await ok('/api/v1/pcom/profiles','GET',undefined,tk);assert.equal(list.items.find(x=>x.id===A).verification_status,'verified');assert.equal(list.items.find(x=>x.id===B).verification_status,'not_verified');
  const r=await submit(w,A,{kind:'first_business',request_key:key('1')});assert.equal((await readReview(f.db,w.key,opTok,r.id)).profile_changed,false);
  const p=await ok('/api/v1/businesses/'+A+'/pcom','GET',undefined,tk);
  await changeNamedPlatform(f.db,w.key,opTok,'pcom',A,{contact_review:true,identity_review:false,eligibility_review:false,publication:false,orders:false,appointments:false,requests:false,expected_revision:p.revision,reason:'Synthetic profile review update'});
  assert.equal((await readReview(f.db,w.key,opTok,r.id)).profile_changed,true);
  await assert.rejects(decide(w,r.id,'approve',1),/stale_review/);
  assert.equal((await status(w,A)).business,'pending');
  assert.equal(await f.count("SELECT COUNT(*) n FROM decision_notices WHERE business_id=?",A),0,'failed/stale approval never notifies');
  await decide(w,r.id,'corrections',1,'Submit current business details');
  assert.equal((await status(w,A)).business,'corrections');
  const fresh=await submit(w,A,{kind:'first_business',request_key:key('2')});assert.equal((await readReview(f.db,w.key,opTok,fresh.id)).profile_changed,false);
  await decide(w,fresh.id,'approve',1);a=await status(w,A);
  assert.equal(a.business,'approved');assert.equal(a.verification_status,'verified');assert.equal(a.can_publish,false,'first menu still requires approval');
  assert.equal((await status(w,B)).business,'not_submitted');
  assert.equal(await f.count("SELECT COUNT(*) n FROM decision_notices WHERE business_id=?",A),2,'both decisions generate immutable notices');
  const notice='/api/v1/businesses/'+A+'/pcom/notices';
  const n=await ok(notice,'GET',undefined,tk);assert.equal(n.unread,2);
  const approval=n.items.find(x=>x.outcome==='approved');assert.equal(approval.kind,'first_business');assert.equal(approval.id,fresh.id);
  assert.equal((await ok('/api/v1/businesses/'+B+'/pcom/notices','GET',undefined,tk)).unread,0);
  await assert.rejects(decide(w,fresh.id,'approve',1),/stale_review/);
  assert.equal(await f.count("SELECT COUNT(*) n FROM decision_notices WHERE business_id=?",A),2,'replayed decision does not duplicate notice');
  let read=await ok(notice,'POST',{id:approval.id},tk);assert.equal(read.unread,1);assert.equal(read.items.find(x=>x.id===approval.id).is_read,true);
  read=await ok(notice,'POST',{id:approval.id},tk);assert.equal(read.unread,1,'read is idempotent');
  assert.equal((await status(w,A)).can_publish,false,'notices and read marks grant no new authority');
});

test('R02B: JPEG and WebP pictures with a thumbnail are stored, published, served with the right type and duplicated; bad files are refused',async t=>{
  const w=await world(t,'gov-img',true),{ok,bad,tk,A,f}=w;
  const jpg=readFileSync(new URL('../../scripts/r02/images/tiny.jpg',import.meta.url)).toString('base64'),webp=readFileSync(new URL('../../scripts/r02/images/tiny.webp',import.meta.url)).toString('base64');
  const a=await menu(w,A,['Tea']),[tea]=a.es;
  await f.db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1,requests=1 WHERE business_id=?').bind(A).run();await approve(f.db,A);
  await ok(a.cp+'/entries/'+tea+'/images','POST',{expected_revision:await a.rev(),alt:'Tea',base64:jpg,thumbnail_base64:webp},tk,201);
  await ok(a.cp+'/entries/'+tea+'/images','POST',{expected_revision:await a.rev(),alt:'Tea two',base64:webp},tk,201);
  await ok(a.cp+'/entries/'+tea+'/images','POST',{expected_revision:await a.rev(),alt:'Tea three',base64:png},tk,201);
  const det=(await ok(a.cp,'GET',undefined,tk)).draft.entries.find(e=>e.id===tea).details.media;
  assert.equal(det.length,3);assert.match(det[0].thumb,/^\/media\/[a-f0-9]{32}$/);assert.equal(det[1].thumb,undefined);
  // refused inputs: wrong signature, SVG, oversize side, corrupt thumbnail
  const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
  for(const bodyB64 of [svg,Buffer.from('not an image at all').toString('base64')])await bad(a.cp+'/entries/'+tea+'/images','POST',{expected_revision:await a.rev(),alt:'x',base64:bodyB64},tk,400);
  await bad(a.cp+'/entries/'+tea+'/images','POST',{expected_revision:await a.rev(),alt:'x',base64:jpg,thumbnail_base64:Buffer.from('junk junk junk').toString('base64')},tk,400);
  await ok(a.cp+'/publish','POST',{expected_revision:await a.rev()},tk);
  const get=async p=>w.call(p,'GET');
  const main=await get(det[0].url),th=await get(det[0].thumb),second=await get(det[1].url),third=await get(det[2].url);
  assert.equal(main.status,200,'main');assert.equal(th.status,200,'thumb '+await th.clone().text());assert.equal(main.headers.get('content-type'),'image/jpeg');assert.equal(th.headers.get('content-type'),'image/webp');assert.equal(second.headers.get('content-type'),'image/webp');assert.equal(third.headers.get('content-type'),'image/png');
  assert.equal(main.headers.get('x-content-type-options'),'nosniff');assert.match(main.headers.get('content-security-policy'),/sandbox/);
  const dup=await ok(a.cp+'/entries/'+tea+'/duplicate','POST',{expected_revision:await a.rev()},tk,201);
  const copy=(await ok(a.cp,'GET',undefined,tk)).draft.entries.find(e=>e.id===dup.id).details.media;
  assert.equal(copy.length,3);assert.ok(copy[0].thumb&&copy[0].thumb!==det[0].thumb);
  // a draft-only (unpublished) copy is never served publicly
  assert.equal((await get(copy[0].url)).status,404);
});
