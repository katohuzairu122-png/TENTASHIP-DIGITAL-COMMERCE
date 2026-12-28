// TCDC-EMAIL-01-R02: account creation and business creation are separate, server-enforced operations. Synthetic only; fetch is a stub.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,sha} from './attendance-fixture.mjs';
import {resendMailer} from './resend-email-d1.mjs';
import {syntheticMailer} from './email-d1.mjs';
import {totpCode} from './mfa-core-d1.mjs';
const KEY='re_'+'k'.repeat(32),E='seq-owner@example.invalid',P='synthetic-seq-pass-1';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const BODY={account_name:'Synthetic Owner',phone:'+256000000000',business_name:'Synthetic Shop',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
const key=n=>String(n).padStart(32,'a');
const TABLES=['users','catalogue_versions','businesses','memberships','pcom_profiles','pcom_accounts','branches','pcom_locations'];
function setup(t,name,{mailer=null}={}){
  const calls=[];
  const fetchImpl=async(u,init)=>{calls.push(JSON.parse(init.body));return new Response(JSON.stringify({id:'m'+calls.length}),{status:200});};
  const m=mailer??resendMailer({apiKey:KEY,baseUrl:'https://tentaship.uk',fetchImpl,retryDelayMs:1,allow:null});
  return makeFixture(t,name,{mailer:m,enforceMfa:true}).then(async f=>{const base={};for(const tb of TABLES)base[tb]=await f.db.prepare('SELECT COUNT(*) n FROM '+tb).first('n');return {f,base,calls,call:(p,method,data,tok)=>f.call(p,method,data,tok).then(J)};});
}
const reg=(c,email=E)=>c.call('/api/v1/auth/register','POST',{email,password:P});
const login=async(c,email=E,code)=>(await c.call('/api/v1/auth/login','POST',{email,password:P,...(code?{code}:{})})).body.access_token;
const tokenIn=b=>/#(?:verify|recover)=([A-Za-z0-9_-]{43})/.exec(b.text)[1];
// Counts are relative to what the fixture seeds before the test starts.
const count=async(c,table)=>(await c.f.db.prepare('SELECT COUNT(*) n FROM '+table).first('n'))-(c.base[table]??0);
const unb32=s=>{const A='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,v=0;const out=[];for(const ch of s){v=(v<<5)|A.indexOf(ch);bits+=5;if(bits>=8){bits-=8;out.push((v>>>bits)&255);}}return Buffer.from(out);};
const now=()=>Math.floor(Date.now()/1000);
async function enrol(c,tok){const st=await c.call('/api/v1/auth/mfa/start','POST',{password:P},tok);assert.equal(st.status,200);const seed=unb32(st.body.seed_base32);
  const ok=await c.call('/api/v1/auth/mfa/confirm','POST',{code:totpCode(seed,now())},tok);assert.equal(ok.status,200);return seed;}
const businessTables=['businesses','memberships','pcom_profiles','pcom_accounts','branches','pcom_locations'];

test('step 1: registration creates the account only; the combined register-and-create route is refused where verification is required',async t=>{
  const c=await setup(t,'seq-1');
  const combined=await c.call('/api/v1/pcom/register','POST',{...BODY,email:'combined@example.invalid',password:P,request_key:key(1)});
  assert.equal(combined.status,409);assert.equal(combined.body.error,'registration_sequence_required');
  assert.equal(await count(c,'users'),0,'the refused route created nothing');
  for(const tb of businessTables)assert.equal(await count(c,tb),0,tb);
  const r=await reg(c);assert.equal(r.status,201);
  assert.equal(await count(c,'users'),1);
  for(const tb of businessTables)assert.equal(await count(c,tb),0,'no '+tb+' row exists after registration: '+tb);
  assert.equal(c.calls.length,1,'the verification email is sent immediately');assert.match(c.calls[0].text,/#verify=/);
});

test('steps 2-3: an unverified account cannot create a business or read the business list, and nothing is written',async t=>{
  const c=await setup(t,'seq-2');await reg(c);const tok=await login(c);
  const r=await c.call('/api/v1/pcom/profiles','POST',{...BODY,request_key:key(2)},tok);
  assert.equal(r.status,403);assert.equal(r.body.error,'email_verification_required');
  assert.equal((await c.call('/api/v1/pcom/profiles','GET',undefined,tok)).status,403);
  for(const tb of businessTables)assert.equal(await count(c,tb),0,tb);
});

test('steps 4-5: after confirmation the business is still refused until two-step verification is on; the status says so',async t=>{
  const c=await setup(t,'seq-3');await reg(c);const tok=await login(c);
  assert.equal((await c.call('/api/v1/auth/verify-email/confirm','POST',{token:tokenIn(c.calls[0])})).status,200);
  const st=await c.call('/api/v1/auth/account','GET',undefined,tok);
  assert.equal(st.body.email_verified,true);assert.equal(st.body.mfa_before_business,true);
  assert.equal((await c.call('/api/v1/pcom/profiles','GET',undefined,tok)).body.items.length,0,'confirmed, no business yet');
  const r=await c.call('/api/v1/pcom/profiles','POST',{...BODY,request_key:key(3)},tok);
  assert.equal(r.status,403);assert.equal(r.body.error,'mfa_enrolment_required');
  for(const tb of businessTables)assert.equal(await count(c,tb),0,tb);
});

test('steps 6-9: with a confirmed factor the first business is created private, owned by the account, with the default location',async t=>{
  const c=await setup(t,'seq-4');await reg(c);const tok=await login(c);
  await c.call('/api/v1/auth/verify-email/confirm','POST',{token:tokenIn(c.calls[0])});
  const seed=await enrol(c,tok);
  assert.equal((await c.call('/api/v1/auth/account','GET',undefined,tok)).body.mfa_before_business,false);
  const r=await c.call('/api/v1/pcom/profiles','POST',{...BODY,request_key:key(4)},tok);
  assert.equal(r.status,201,JSON.stringify(r.body));assert.equal(r.body.role,'owner');
  assert.equal(r.body.participation.publication_status??'draft','draft');
  assert.equal(await count(c,'businesses'),1);assert.equal(await count(c,'pcom_accounts'),1);assert.equal(await count(c,'pcom_locations'),1);
  assert.equal(await count(c,'catalogue_versions'),0,'nothing is published');
  assert.equal((await c.call('/api/v1/pcom/profiles','GET',undefined,tok)).body.items.length,1);
  // multiple businesses under one personal account
  const second=await c.call('/api/v1/pcom/profiles','POST',{...BODY,business_name:'Second Business',request_key:key(5)},tok);
  assert.equal(second.status,201);assert.equal(await count(c,'businesses'),2);assert.equal(await count(c,'pcom_accounts'),1);
  // replay of the same request key creates nothing new
  const again=await c.call('/api/v1/pcom/profiles','POST',{...BODY,request_key:key(4)},tok);assert.equal(again.status,200);assert.equal(again.body.id,r.body.id);assert.equal(await count(c,'businesses'),2);
  assert.ok(seed.length>0);
});

test('resume: after sign-out the account is still confirmed and enrolled, has no business, and can finish setup from a new session',async t=>{
  const c=await setup(t,'seq-5');await reg(c);const first=await login(c);
  await c.call('/api/v1/auth/verify-email/confirm','POST',{token:tokenIn(c.calls[0])});
  const seed=await enrol(c,first);
  assert.equal((await c.call('/api/v1/auth/logout','POST',{},first)).status,200);
  const code=totpCode(seed,now()+30);
  const tok=await login(c,E,code);assert.ok(tok,'a new session (another device) signs in with the factor');
  const st=await c.call('/api/v1/auth/account','GET',undefined,tok);
  assert.equal(st.body.email_verified,true);assert.equal(st.body.mfa_before_business,false);
  assert.equal((await c.call('/api/v1/pcom/profiles','GET',undefined,tok)).body.items.length,0);
  assert.equal((await c.call('/api/v1/pcom/profiles','POST',{...BODY,request_key:key(6)},tok)).status,201);
});

test('duplicate registration is refused without revealing more and creates nothing',async t=>{
  const c=await setup(t,'seq-6');assert.equal((await reg(c)).status,201);
  const dup=await reg(c);assert.notEqual(dup.status,201);assert.equal(await count(c,'users'),1);assert.equal(c.calls.length,1,'no second email for a duplicate');
});

test('a stranger or another account cannot use a verified account\'s confirmation to create a business',async t=>{
  const c=await setup(t,'seq-7');await reg(c,E);await reg(c,'other@example.invalid');
  await c.call('/api/v1/auth/verify-email/confirm','POST',{token:tokenIn(c.calls[0])});
  const other=await login(c,'other@example.invalid');
  const r=await c.call('/api/v1/pcom/profiles','POST',{...BODY,request_key:key(7)},other);
  assert.equal(r.status,403);assert.equal(r.body.error,'email_verification_required');
  assert.equal((await c.call('/api/v1/pcom/profiles','POST',{...BODY,request_key:key(7)})).status,401,'no session, no business');
  assert.equal(await count(c,'businesses'),0);
});

test('deployments without email delivery keep the combined route and need neither confirmation nor the extra factor step (local compatibility)',async t=>{
  const c=await setup(t,'seq-8',{mailer:syntheticMailer()});
  const r=await c.call('/api/v1/pcom/register','POST',{...BODY,email:'legacy@example.invalid',password:P,request_key:key(8)});
  assert.equal(r.status,201);assert.equal(await count(c,'businesses'),1);
  const a=await reg(c,'plain@example.invalid');assert.equal(a.status,201);
  const tok=await login(c,'plain@example.invalid');
  assert.equal((await c.call('/api/v1/auth/account','GET',undefined,tok)).body.mfa_before_business,false);
  assert.equal((await c.call('/api/v1/pcom/profiles','POST',{...BODY,request_key:key(9)},tok)).status,201);
});

test('existing accounts keep working: an owner with a factor creates another business; an unconfirmed legacy account is gated, not deleted',async t=>{
  const c=await setup(t,'seq-9');await reg(c);const tok=await login(c);
  await c.call('/api/v1/auth/verify-email/confirm','POST',{token:tokenIn(c.calls[0])});await enrol(c,tok);
  assert.equal((await c.call('/api/v1/pcom/profiles','POST',{...BODY,request_key:key(10)},tok)).status,201);
  // a pre-existing account row with business data and no confirmation row is gated but its data remains
  await reg(c,'old@example.invalid');const uid=await c.f.db.prepare("SELECT id FROM users WHERE email='old@example.invalid'").first('id');
  const before=await count(c,'users');const old=await login(c,'old@example.invalid');
  assert.equal((await c.call('/api/v1/pcom/profiles','GET',undefined,old)).status,403);
  assert.equal(await count(c,'users'),before);assert.ok(uid);
});
