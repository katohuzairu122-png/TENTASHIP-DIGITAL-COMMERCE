// TCDC-MVP-01A: native credential maintenance and session revocation. Real routes, real D1, synthetic data.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture} from './attendance-fixture.mjs';
const body=async r=>({status:r.status,body:await r.json().catch(()=>null)});
test('password change verifies the current password and revokes every session atomically',async t=>{
  const f=await makeFixture(t,'acct-sec');
  const E='mvp-owner@example.invalid',P1='first-synthetic-pass-1',P2='second-synthetic-pass-2';
  assert.equal((await body(await f.call('/api/v1/auth/register','POST',{email:E,password:P1}))).status,201);
  const login=async p=>body(await f.call('/api/v1/auth/login','POST',{email:E,password:p}));
  const a=await login(P1),b=await login(P1);assert.equal(a.status,200);assert.equal(b.status,200);
  const other=await login(P1);
  const pw=(token,cur,next)=>f.call('/api/v1/auth/password','POST',{current_password:cur,new_password:next},token);
  assert.equal((await body(await pw(undefined,P1,P2))).status,401,'anonymous');
  assert.equal((await body(await pw('x'.repeat(43),P1,P2))).status,401,'unknown token');
  assert.equal((await body(await pw(a.body.access_token,'wrong-current-pass-9',P2))).status,401,'wrong current');
  assert.equal((await body(await pw(a.body.access_token,P1,'short'))).status,400,'weak new');
  assert.equal((await body(await pw(a.body.access_token,P1,P1))).status,400,'unchanged');
  assert.equal((await body(await f.call('/api/v1/auth/password','POST',{current_password:P1,new_password:P2,role:'owner'},a.body.access_token))).status,400,'unknown field');
  const ok=await body(await pw(a.body.access_token,P1,P2));assert.equal(ok.status,200);assert.equal(ok.body.sessions_revoked,true);
  for(const s of [a,b,other])assert.equal(await f.db.prepare('SELECT COUNT(*) n FROM sessions WHERE token_hash=?').bind(await (await import('./commercial-d1.mjs')).hashToken(s.body.access_token)).first('n'),0,'all sessions gone');
  assert.equal((await login(P1)).status,401,'old password rejected');
  assert.equal((await login(P2)).status,200,'new password accepted');
  const hash=await f.db.prepare('SELECT password_hash h FROM users WHERE email=?').bind(E).first('h');
  assert.match(hash,/^[a-f0-9]{32}:[a-f0-9]{64}$/);assert.ok(!hash.includes(P2));
});
test('revoke-all ends only the caller\'s sessions; other accounts are untouched',async t=>{
  const f=await makeFixture(t,'acct-sec2');
  const reg=(e)=>f.call('/api/v1/auth/register','POST',{email:e,password:'synthetic-pass-abcdef'});
  await reg('u1@example.invalid');await reg('u2@example.invalid');
  const login=async e=>(await body(await f.call('/api/v1/auth/login','POST',{email:e,password:'synthetic-pass-abcdef'}))).body.access_token;
  const u1a=await login('u1@example.invalid'),u1b=await login('u1@example.invalid'),u2=await login('u2@example.invalid');
  assert.equal((await body(await f.call('/api/v1/auth/sessions/revoke-all','POST',{},undefined))).status,401);
  const r=await body(await f.call('/api/v1/auth/sessions/revoke-all','POST',{},u1a));assert.equal(r.status,200);assert.equal(r.body.revoked,2);
  assert.equal((await body(await f.call('/api/v1/auth/sessions/revoke-all','POST',{},u1b))).status,401,'revoked session cannot act');
  assert.equal((await body(await f.call('/api/v1/auth/sessions/revoke-all','POST',{},u2))).body.revoked,1,'other account had its own session');
});
