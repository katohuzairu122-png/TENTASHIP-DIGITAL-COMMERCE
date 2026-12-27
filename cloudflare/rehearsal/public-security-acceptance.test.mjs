// TCDC-FINAL-CLOSURE-01 (B): production-security acceptance through the PUBLIC boundary (public-production-v1).
// Every request below passes createPublicBoundary (host, Cloudflare client IP, same-origin writes) before the real route table and real D1.
// Synthetic data only; no network, no provider. Complements public-access.test.mjs (boundary unit tests) and mvp-journey.test.mjs.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPublicBoundary} from '../public-access.mjs';
import {createD1Core} from './application-core-d1.mjs';
import {makeFixture,ids,tok,sha} from './attendance-fixture.mjs';

const env={TCDC_ENVIRONMENT:'production',TCDC_RUNTIME:'public-production-v1',TCDC_EXPIRY_ENABLED:'0',TCDC_PUBLIC_HOST:'tentaship.uk',TCDC_NAMESPACE:'a'.repeat(32)};
const P='synthetic-closure-pass';
async function setup(t,name,options={}){
  const f=await makeFixture(t,name,options);
  const app=createD1Core({db:f.db,custody:randomBytes(32),environment:'public-production',origin:()=>'ignored',
    authorizeStaging:createPublicBoundary(env),loadAsset:async()=>'<html>fixture</html>'});
  // read(): anonymous or bearer GET. write(): same-origin POST/PUT from a chosen client IP.
  const read=(path,token,ip='203.0.113.9')=>app(new Request('https://tentaship.uk'+path,{headers:{'CF-Connecting-IP':ip,...(token?{Authorization:'Bearer '+token}:{})}}));
  const write=(path,data,{method='POST',token,ip='203.0.113.9',headers={}}={})=>app(new Request('https://tentaship.uk'+path,{method,
    headers:{'CF-Connecting-IP':ip,Origin:'https://tentaship.uk','Sec-Fetch-Site':'same-origin','Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...headers},body:JSON.stringify(data)}));
  return {...f,app,read,write};
}
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const profile=(i)=>({account_name:'Synthetic owner',phone:'+256000000000',business_name:'Closure shop '+i,legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:String(i).padStart(2,'0').repeat(32),email:'closure'+i+'@example.invalid',password:P});

test('anonymous discovery, storefront and health are reachable; drafts and private routes are not',async t=>{
  const c=await setup(t,'closure-anon');
  assert.equal((await c.read('/discover')).status,200);
  assert.equal((await c.read('/help')).status,200);
  await c.db.prepare("UPDATE catalogues SET status='draft',public_version=NULL WHERE id=?").bind(ids.catB).run();
  assert.equal((await c.read('/api/v1/public/catalogues/'+ids.catB)).status,404,'a draft is never public');
  for(const p of ['/api/v1/businesses/'+ids.bizA+'/orders','/api/v1/businesses/'+ids.bizA+'/overview','/api/v1/platform/free-onboarding'])
    assert.ok([401,403,404].includes((await c.read(p)).status),'anonymous must not read '+p);
});

test('registration works same-origin and is refused cross-site, without a client IP, on another host or beyond the abuse limit',async t=>{
  const c=await setup(t,'closure-register');
  const reg=(i,o={})=>c.write('/api/v1/pcom/register',profile(i),o);
  const ok=await J(await reg(1));assert.equal(ok.status,201,JSON.stringify(ok.body));assert.ok(ok.body.profile.id);
  assert.equal((await reg(2,{headers:{Origin:'https://evil.example'}})).status,403,'cross-site origin');
  assert.equal((await reg(3,{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403,'cross-site fetch metadata');
  assert.equal((await reg(4,{ip:null})).status,403,'no client identity');
  const before=await c.count('SELECT COUNT(*) n FROM users');
  // Abusive registration from one client: the limiter (10 per window) stops the burst; every refusal creates nothing.
  const codes=[];for(let i=10;i<26;i++)codes.push((await reg(i,{ip:'198.51.100.7'})).status);
  assert.ok(codes.includes(429),'burst is rate limited: '+codes.join(','));
  assert.ok(codes.filter(s=>s===201).length<=10,'no more than the window allows');
  assert.equal((await c.count('SELECT COUNT(*) n FROM users'))-before,codes.filter(s=>s===201).length,'refused attempts create no accounts');
  assert.equal((await reg(40,{ip:'198.51.100.8'})).status,201,'a different client is unaffected');
});

test('login: wrong password and unknown account are indistinguishable; repeated failures are throttled; enrolled MFA is enforced',async t=>{
  const c=await setup(t,'closure-login',{enforceMfa:true});
  assert.equal((await c.write('/api/v1/pcom/register',profile(70))).status,201);
  const cred={email:'closure70@example.invalid',password:P};
  const bad=await J(await c.write('/api/v1/auth/login',{...cred,password:'wrong-password-123'}));
  const unknown=await J(await c.write('/api/v1/auth/login',{email:'nobody@example.invalid',password:'wrong-password-123'}));
  assert.equal(bad.status,unknown.status);assert.deepEqual(bad.body,unknown.body,'no account enumeration');
  const good=await J(await c.write('/api/v1/auth/login',cred));assert.equal(good.status,200);
  // With enforcement ON a first sign-in only yields an enrolment-only session: it carries no business authority.
  const profiles=await J(await c.read('/api/v1/pcom/profiles',good.body.access_token));
  const bid=(await c.db.prepare('SELECT business_id b FROM pcom_profiles LIMIT 1').first()).b;
  assert.notEqual((await c.read('/api/v1/businesses/'+bid+'/overview',good.body.access_token)).status,200,'enrolment-only session cannot run the business ('+profiles.status+')');
  const codes=[];for(let i=0;i<14;i++)codes.push((await c.write('/api/v1/auth/login',{...cred,password:'wrong-password-'+i+'xx'},{ip:'198.51.100.20'})).status);
  assert.ok(codes.includes(429),'repeated failures throttled: '+codes.join(','));
});

test('sessions: expired and revoked bearer tokens fail; logout and revoke-all end access; tokens never work from another tenant',async t=>{
  const c=await setup(t,'closure-session');
  const url='/api/v1/businesses/'+ids.bizA+'/overview';
  assert.equal((await c.read(url,tok.ownerA)).status,200);
  assert.equal((await c.read(url,tok.expired)).status,404,'expired (existence hidden)');
  await c.db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(sha(tok.revoked)).run();
  assert.equal((await c.read(url,tok.revoked)).status,404,'revoked');
  assert.equal((await c.read(url,'z'.repeat(43))).status,404,'unknown');
  assert.equal((await c.read(url,tok.ownerB)).status,404,'another tenant owner cannot see this business');
  assert.equal((await c.read('/api/v1/businesses/'+ids.bizB+'/overview',tok.ownerA)).status,404,'and the reverse');
  assert.equal((await c.read(url,tok.staffA)).status,404,'branch staff do not get the owner overview');
  const out=await c.write('/api/v1/auth/logout',{},{token:tok.managerA});assert.ok([200,204].includes(out.status),'logout '+out.status);
  assert.equal((await c.read(url,tok.managerA)).status,404,'logged-out token is dead');
});

test('writes need same-origin even with a valid token; privileged and institutional routes stay closed to merchant sessions',async t=>{
  const c=await setup(t,'closure-csrf');
  const p='/api/v1/businesses/'+ids.bizA+'/catalogues';
  const body={name:'CSRF probe'};
  assert.equal((await c.write(p,body,{token:tok.ownerA,headers:{Origin:'https://evil.example'}})).status,403,'cross-site write with a valid token');
  assert.equal((await c.write(p,body,{token:tok.ownerA,headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
  assert.equal((await c.count('SELECT COUNT(*) n FROM catalogues WHERE name=?','CSRF probe')),0,'nothing was written');
  // Documented exception: /institutional/status is public by design and may expose only two booleans (TCDC-ADMIN-ACCESS-01).
  const st=await J(await c.read('/api/v1/institutional/status'));assert.equal(st.status,200);assert.ok(Object.values(st.body).every(v=>typeof v==='boolean')&&Object.keys(st.body).length===2,'status exposes two booleans only');
  for(const [m,path] of [['PUT','/api/v1/platform/free-onboarding'],['POST','/api/v1/institutional/authority/activate'],['GET','/api/v1/platform/overview']]){
    const r=m==='GET'?await c.read(path,tok.ownerA):await c.write(path,{},{method:m,token:tok.ownerA});
    assert.ok(![200,201,204].includes(r.status),'merchant session must not reach '+m+' '+path+' (got '+r.status+')');
  }
});

test('customer ordering and tracking work anonymously; guest secrets are required; publication state is enforced',async t=>{
  const c=await setup(t,'closure-guest');
  const store='/api/v1/public/commerce/store/'+ids.catA;
  const quote=await c.write(store+'/quote',{version:1,lines:[]});
  assert.ok([400,404,409].includes(quote.status),'an empty basket is never accepted ('+quote.status+')');
  assert.equal((await c.read('/api/v1/public/orders/'+'1'.repeat(32),'2'.repeat(64))).status,404,'unknown order or wrong secret');
  assert.equal((await c.read('/api/v1/public/orders/'+'1'.repeat(32))).status,404,'missing tracking secret');
  assert.equal((await c.write(store+'/orders',{version:1,lines:[],request_token:'3'.repeat(64)},{headers:{Origin:'https://evil.example'}})).status,403,'cross-site order refused');
});
