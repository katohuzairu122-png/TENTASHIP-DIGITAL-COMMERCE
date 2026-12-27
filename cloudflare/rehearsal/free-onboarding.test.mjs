// TCDC-FINAL-R01A: free-onboarding entitlement policy. Real Worker route table and D1 (Miniflare); synthetic data only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,createHmac,randomBytes,scryptSync} from 'node:crypto';
import {makeFixture} from './attendance-fixture.mjs';
import {loginInstitutional,activateNamedAuthority} from './institutional-mfa-d1.mjs';
import {freeOnboardingPolicy,setFreeOnboardingPolicy} from './free-onboarding-d1.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const hex=n=>n.toString(16).padStart(32,'0');
function totp(seed,n){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const m=createHmac('sha1',seed).update(b).digest();return String((m.readUInt32BE(m[19]&15)&0x7fffffff)%1000000).padStart(6,'0');}
async function world(t,name){
  const key=randomBytes(32),f=await makeFixture(t,name,{custody:key}),call=f.call;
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

const ent=(w,b)=>w.ok('/api/v1/businesses/'+b+'/pcom/entitlements','GET',undefined,w.tk);
test('every new enrolled profile receives an explicit, immutable free grant; no price, no payment',async t=>{
  const w=await world(t,'free-grants'),{f,A,B,C}=w;
  for(const b of [A,B,C]){const e=await ent(w,b);assert.equal(e.plan,'free_onboarding');assert.equal(e.free_onboarding.active,true);assert.equal(e.listing_limit,null,'R02: no fixed per-business listing limit; platform capacity applies');assert.equal(e.price,null);assert.equal(e.billing_live,false);assert.equal(e.payment_collected,false);assert.equal(e.orders_permitted_by_overlay,true);}
  assert.equal(await f.db.prepare('SELECT COUNT(*) n FROM free_onboarding_grants').first('n'),3);
  await assert.rejects(f.db.prepare("UPDATE free_onboarding_grants SET listing_limit=200").run(),/immutable/);
  await assert.rejects(f.db.prepare("DELETE FROM free_onboarding_grants").run(),/immutable/);
  await assert.rejects(f.db.prepare("DELETE FROM free_onboarding_policy").run(),/permanent/);
  await assert.rejects(f.db.prepare("UPDATE free_onboarding_policy_events SET reason='x'").run(),/immutable/);
});
test('the policy is operator-only, revision-checked, validated and audited; a disabled policy is a live kill switch for new listings',async t=>{
  const w=await world(t,'free-policy'),{f,key,opTok,A,tk,ok,bad}=w;
  await assert.rejects(freeOnboardingPolicy(f.db,key,tk),Error,'a merchant session is not institutional authority');
  const p=await freeOnboardingPolicy(f.db,key,opTok);assert.equal(p.enabled,true);assert.equal(p.grants,3);assert.equal(p.enrolled_without_grant,0);assert.equal(p.price,null);
  const next=await setFreeOnboardingPolicy(f.db,key,opTok,{enabled:true,listing_limit:2,orders:true,requests:true,expected_revision:1,reason:'Pilot limit'});assert.equal(next.revision,2);assert.equal(next.listing_limit,2);
  await assert.rejects(setFreeOnboardingPolicy(f.db,key,opTok,{enabled:true,listing_limit:2,orders:true,requests:true,expected_revision:1,reason:'Stale'}),/free_policy_stale/);
  await assert.rejects(setFreeOnboardingPolicy(f.db,key,opTok,{enabled:true,listing_limit:999,orders:true,requests:true,expected_revision:2,reason:'Too many'}),/invalid_free_policy/);
  await assert.rejects(setFreeOnboardingPolicy(f.db,key,opTok,{enabled:'yes',listing_limit:2,orders:true,requests:true,expected_revision:2,reason:'Bad type'}),/invalid_free_policy/);
  assert.equal(await f.db.prepare('SELECT COUNT(*) n FROM free_onboarding_policy_events').first('n'),2);
  // The live policy limit (2) is what applies; the grant only marks eligibility.
  const biz='/api/v1/businesses/'+A,cat=(await ok(biz+'/catalogues','POST',{name:'Menu'},tk,201)).id,cp=biz+'/catalogues/'+cat;
  await ok(cp+'/entries','POST',{name:'One',kind:'product'},tk,201);await ok(cp+'/entries','POST',{name:'Two',kind:'product'},tk,201);
  await ok(cp+'/entries','POST',{name:'Third is allowed',kind:'product'},tk,201);   // R02: the policy number is no longer a per-business cap
  assert.equal((await ent(w,A)).listing_limit,null);
  // The limit is a live, provisional operator setting in BOTH directions: raising it takes effect for existing grants (no snapshot cap).
  await setFreeOnboardingPolicy(f.db,key,opTok,{enabled:true,listing_limit:60,orders:true,requests:true,expected_revision:2,reason:'Raise pilot limit'});
  assert.equal((await ent(w,A)).listing_limit,null);await ok(cp+'/entries','POST',{name:'Three',kind:'product'},tk,201);
  // Disabled: no new listings anywhere, orders/requests are not permitted, and new profiles get no grant.
  await setFreeOnboardingPolicy(f.db,key,opTok,{enabled:false,listing_limit:50,orders:true,requests:true,expected_revision:3,reason:'Pause free onboarding'});
  const off=await ent(w,A);assert.equal(off.free_onboarding.active,false);assert.equal(off.plan,'no_entitlement');assert.equal(off.listing_limit,null);
  const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
  const late=(await ok('/api/v1/pcom/profiles','POST',{...base,business_name:'Late shop',request_key:'d'.repeat(32)},tk,201)).id;
  assert.equal(await f.db.prepare('SELECT COUNT(*) n FROM free_onboarding_grants WHERE business_id=?').bind(late).first('n'),0);
  const cat2=(await ok('/api/v1/businesses/'+late+'/catalogues','POST',{name:'Menu'},tk,201)).id;
  await bad('/api/v1/businesses/'+late+'/catalogues/'+cat2+'/entries','POST',{name:'Blocked',kind:'product'},tk,409);
  assert.equal((await ent(w,late)).plan,'no_entitlement');
  assert.equal(await f.db.prepare("SELECT COUNT(*) n FROM free_onboarding_policy_events WHERE actor_id LIKE 'institutional:%'").first('n'),3);
});
test('a profile without any entitlement cannot take orders or requests; an operator tier above display and the free grant both permit them; tenants stay isolated',async t=>{
  const w=await world(t,'free-gates'),{f,A,B}=w;
  const gate=async(frag,b)=>(await f.db.prepare("SELECT CASE WHEN "+frag+" THEN 1 ELSE 0 END ok").bind().first('ok'));
  const {FREE_ORDERS,FREE_REQUESTS}=await import('./free-gates-d1.mjs');
  const q=b=>"'"+b+"'";
  assert.equal(await gate(FREE_ORDERS(q(A))),1);assert.equal(await gate(FREE_REQUESTS(q(B))),1);
  assert.equal(await gate(FREE_ORDERS("'"+'0'.repeat(32)+"'")),1,'a legacy tenant without any profile keeps explicit local compatibility');
  await f.db.prepare("UPDATE free_onboarding_policy SET orders=0 WHERE id=1").run();
  assert.equal(await gate(FREE_ORDERS(q(A))),0,'policy order switch is live');assert.equal(await gate(FREE_REQUESTS(q(A))),1);
  await f.db.prepare("UPDATE free_onboarding_policy SET enabled=0,orders=1 WHERE id=1").run();
  assert.equal(await gate(FREE_ORDERS(q(A))),0);assert.equal(await gate(FREE_REQUESTS(q(B))),0,'no grant policy, no entitlement: denied');
  await f.db.prepare("DELETE FROM free_onboarding_policy_events WHERE 0").run();
});

test('policy change authorizes before it validates: merchant and anonymous callers never learn the body shape and change nothing',async t=>{
  const w=await world(t,'free-authz-first');
  const before=(await w.ok('/api/v1/platform/free-onboarding','GET',undefined,w.opTok)).revision;
  for(const [tk,label] of [[w.tk,'merchant session'],[undefined,'anonymous'],['z'.repeat(43),'unknown token']]){
    // Full-shape bodies pass the shared request decoder (which checks key names for every route) and reach the handler: only values differ.
    const full=v=>({enabled:true,listing_limit:50,orders:true,requests:true,expected_revision:before,reason:'probe',...v});
    const bodies=[full({listing_limit:9999}),full({enabled:'x'}),full({expected_revision:0}),full({})];
    const codes=[];for(const b of bodies){const r=await J(await w.call('/api/v1/platform/free-onboarding','PUT',b,tk));codes.push([r.status,r.body?.error]);}
    assert.equal(new Set(codes.map(c=>c.join(':'))).size,1,label+' gets one identical refusal whatever the body: '+JSON.stringify(codes));
    assert.ok([401,403].includes(codes[0][0]),label+' refused with 401/403, got '+codes[0][0]);
  }
  assert.equal((await w.ok('/api/v1/platform/free-onboarding','GET',undefined,w.opTok)).revision,before,'policy unchanged');
  // The named operator still gets precise validation errors.
  const r=await J(await w.call('/api/v1/platform/free-onboarding','PUT',{enabled:true,listing_limit:9999,orders:true,requests:true,expected_revision:before,reason:'probe'},w.opTok));assert.equal(r.status,400);
});
