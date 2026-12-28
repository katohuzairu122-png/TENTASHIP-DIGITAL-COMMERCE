// MIGRATION-R01 correction 6: recovery-code regeneration. Synthetic accounts only; real Worker routes and D1.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture} from './attendance-fixture.mjs';
import {syntheticMailer} from './email-d1.mjs';
import {totpCode} from './mfa-core-d1.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const E='regen-owner@example.invalid',P='synthetic-regen-pass-1';
const unb32=s=>{const A='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,v=0;const out=[];for(const c of s){v=(v<<5)|A.indexOf(c);bits+=5;if(bits>=8){bits-=8;out.push((v>>>bits)&255);}}return Buffer.from(out);};
const now=()=>Math.floor(Date.now()/1000);
async function setup(t,name){
  const f=await makeFixture(t,name,{mailer:syntheticMailer()});
  await f.call('/api/v1/auth/register','POST',{email:E,password:P});
  const s=(await f.call('/api/v1/auth/login','POST',{email:E,password:P}).then(J)).body.access_token;
  const call=(p,b,tok=s)=>f.call(p,'POST',b,tok===null?undefined:tok).then(J);
  const st=await call('/api/v1/auth/mfa/start',{password:P});const seed=unb32(st.body.seed_base32);
  const ok=await call('/api/v1/auth/mfa/confirm',{code:totpCode(seed,now())});assert.equal(ok.status,200);
  return {f,call,seed,codes:ok.body.recovery_codes,s};
}
const R='/api/v1/auth/mfa/recovery-codes';
const count=(c)=>c.f.db.prepare('SELECT COUNT(*) n FROM merchant_mfa_recovery_codes WHERE used_at IS NULL').first('n');
test('regeneration needs session, password and a live code; old codes stop working and new ones work once',async t=>{
  const c=await setup(t,'regen-flow');
  assert.equal((await c.call(R,{password:P,code:'111111'},null)).status,401,'anonymous refused');
  assert.equal((await c.call(R,{password:'wrong-password-123',code:totpCode(c.seed,now()+30)})).status,401);
  assert.equal((await c.call(R,{password:P,code:'111111'})).status,401,'bad code');
  assert.deepEqual([c.codes.length,await count(c)],[8,8],'failed attempts changed nothing');
  const at=now()+30; // pinned: recomputing from the clock could cross a 30 s step between the use and its replay, which is a fresh valid code, not a replay
  const r=await c.call(R,{password:P,code:totpCode(c.seed,at)});
  assert.equal(r.status,200);assert.equal(r.body.recovery_codes.length,8);assert.equal(r.body.previous_codes_invalidated,true);
  assert.equal(await c.f.db.prepare('SELECT COUNT(*) n FROM merchant_mfa_recovery_codes').first('n'),8,'only the new set exists');
  const login=b=>c.f.call('/api/v1/auth/login','POST',{email:E,password:P,...b}).then(J);
  assert.equal((await login({code:c.codes[0]})).status,401,'old code refused');
  assert.equal((await login({code:r.body.recovery_codes[0]})).status,200,'new code accepted');
  assert.equal((await login({code:r.body.recovery_codes[0]})).status,401,'single use');
  assert.equal((await J(await c.f.call('/api/v1/auth/account','GET',undefined,c.s))).body.mfa.recovery_codes_remaining,7);
  assert.equal((await c.call(R,{password:P,code:totpCode(c.seed,at)})).status,401,'TOTP replay refused');
});
test('a recovery code can authorize regeneration and is consumed with the old set',async t=>{
  const c=await setup(t,'regen-recovery');
  const r=await c.call(R,{password:P,code:c.codes[3]});assert.equal(r.status,200);
  assert.equal(await count(c),8);
  assert.equal((await c.call(R,{password:P,code:c.codes[3]})).status,401);
});
test('concurrent regenerations with one TOTP code: exactly one wins and the stored set equals the winner\'s',async t=>{
  const c=await setup(t,'regen-race');const code=totpCode(c.seed,now()+30);
  const rs=await Promise.all([1,2,3].map(()=>c.call(R,{password:P,code})));
  const ok=rs.filter(r=>r.status===200);assert.equal(ok.length,1);
  assert.equal(await c.f.db.prepare('SELECT COUNT(*) n FROM merchant_mfa_recovery_codes').first('n'),8);
  const login=x=>c.f.call('/api/v1/auth/login','POST',{email:E,password:P,code:x}).then(J);
  assert.equal((await login(ok[0].body.recovery_codes[0])).status,200);
});
test('not enrolled and other accounts are refused',async t=>{
  const f=await makeFixture(t,'regen-iso',{mailer:syntheticMailer()});
  await f.call('/api/v1/auth/register','POST',{email:E,password:P});
  const s=(await f.call('/api/v1/auth/login','POST',{email:E,password:P}).then(J)).body.access_token;
  assert.equal((await f.call(R,'POST',{password:P,code:'111111'},s).then(J)).status,409,'no factor');
  const c=await setup(t,'regen-iso2');
  await c.f.call('/api/v1/auth/register','POST',{email:'other@example.invalid',password:P});
  const o=(await c.f.call('/api/v1/auth/login','POST',{email:'other@example.invalid',password:P}).then(J)).body.access_token;
  assert.equal((await c.call(R,{password:P,code:totpCode(c.seed,now()+30)},o)).status,409,'other account has no factor, cannot touch this one');
  assert.equal(await count(c),8);
});
