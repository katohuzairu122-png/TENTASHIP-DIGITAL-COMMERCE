// TCDC-UAT-04A: reload-safe merchant sessions. HttpOnly cookie resumes the SAME server session; no renewal, no MFA bypass. Synthetic data only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {makeFixture} from './attendance-fixture.mjs';
const cred={email:'resume-merchant@example.invalid',password:'synthetic-resume-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function world(t,name){
  const f=await makeFixture(t,name,{custody:randomBytes(32)});
  const req=(p,{method='GET',data,token,cookie,resume,proto='http'}={})=>f.app(new Request(proto+'://127.0.0.1'+p,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(cookie?{Cookie:cookie}:{}),...(resume?{'X-TCDC-Resume':'1'}:{}),...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})}));
  const reg=await req('/api/v1/pcom/register',{method:'POST',data:{...base,business_name:'Resume Cafe',request_key:'a'.repeat(32),...cred}});
  assert.equal(reg.status,201);
  return {f,req};
}
const cookiePair=r=>{const c=r.headers.get('set-cookie');assert.ok(c,'Set-Cookie present');return c.split(';')[0];};
test('login sets an HttpOnly SameSite=Strict cookie and resume returns the same live session',async t=>{
  const {req}=await world(t,'resume-ok');
  const login=await req('/api/v1/auth/login',{method:'POST',data:cred});assert.equal(login.status,200);
  const body=await login.json(),sc=login.headers.get('set-cookie');
  assert.match(sc,/HttpOnly/);assert.match(sc,/SameSite=Strict/);assert.match(sc,/Max-Age=\d+/);assert.doesNotMatch(sc,/Secure/,'plain loopback is not https');
  assert.ok(!JSON.stringify(body).includes('cookie'));
  const r=await req('/api/v1/auth/session/resume',{method:'POST',cookie:cookiePair(login),resume:true});
  assert.equal(r.status,200);const j=await r.json();
  assert.equal(j.access_token,body.access_token);assert.equal(j.expires_at,body.expires_at,'lifetime is never extended');
  assert.equal((await req('/api/v1/pcom/account',{token:j.access_token})).status,200);
});
test('resume refuses missing header, missing or forged cookie, and wrong method',async t=>{
  const {req}=await world(t,'resume-refuse');
  const login=await req('/api/v1/auth/login',{method:'POST',data:cred}),ck=cookiePair(login);
  assert.equal((await req('/api/v1/auth/session/resume',{method:'POST',cookie:ck})).status,400,'cross-site style request without custom header');
  assert.equal((await req('/api/v1/auth/session/resume',{method:'POST',resume:true})).status,401);
  assert.equal((await req('/api/v1/auth/session/resume',{method:'POST',resume:true,cookie:'tcdc_session='+'A'.repeat(43)})).status,401);
  assert.equal((await req('/api/v1/auth/session/resume',{method:'POST',resume:true,cookie:'tcdc_session=not-a-token'})).status,401);
  assert.equal((await req('/api/v1/auth/session/resume',{method:'GET',resume:true,cookie:ck})).status,405);
});
test('logout and revoke-all clear the cookie and end resumption',async t=>{
  const {req}=await world(t,'resume-revoke');
  for(const path of ['/api/v1/auth/logout','/api/v1/auth/sessions/revoke-all']){
    const login=await req('/api/v1/auth/login',{method:'POST',data:cred}),ck=cookiePair(login),tk=(await login.json()).access_token;
    const out=await req(path,{method:'POST',data:{},token:tk});assert.equal(out.status,200);
    assert.match(out.headers.get('set-cookie'),/Max-Age=0/);
    assert.equal((await req('/api/v1/auth/session/resume',{method:'POST',resume:true,cookie:ck})).status,401,path);
  }
});
test('expired server sessions cannot be resumed from a surviving cookie',async t=>{
  const {f,req}=await world(t,'resume-expired');
  const login=await req('/api/v1/auth/login',{method:'POST',data:cred}),ck=cookiePair(login);
  await f.db.prepare('UPDATE sessions SET expires_at=unixepoch()-1').run();
  assert.equal((await req('/api/v1/auth/session/resume',{method:'POST',resume:true,cookie:ck})).status,401);
});
test('over https the cookie is __Host- prefixed, Secure and path-scoped to the whole origin',async t=>{
  const {req}=await world(t,'resume-https');
  const login=await req('/api/v1/auth/login',{method:'POST',data:cred,proto:'https'});
  const sc=login.headers.get('set-cookie');assert.match(sc,/^__Host-tcdc_session=/);assert.match(sc,/; Secure/);assert.match(sc,/Path=\//);assert.match(sc,/HttpOnly/);
  const r=await req('/api/v1/auth/session/resume',{method:'POST',resume:true,cookie:cookiePair(login),proto:'https'});assert.equal(r.status,200);
});
