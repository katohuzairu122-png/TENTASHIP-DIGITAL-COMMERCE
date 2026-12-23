// NEW-TDC-05: merchant TOTP MFA through the real Worker routes and D1. Synthetic accounts only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,sha} from './attendance-fixture.mjs';
import {syntheticMailer} from './email-d1.mjs';
import {totpCode} from './mfa-core-d1.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const E='mfa-owner@example.invalid',P='synthetic-mfa-pass-1',P2='replacement-synthetic-pass-2';
const unb32=s=>{const A='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,v=0;const out=[];for(const c of s){v=(v<<5)|A.indexOf(c);bits+=5;if(bits>=8){bits-=8;out.push((v>>>bits)&255);}}return Buffer.from(out);};
const now=()=>Math.floor(Date.now()/1000);
async function setup(t,name,mailer=syntheticMailer()){
  const f=await makeFixture(t,name,{mailer});
  await f.call('/api/v1/auth/register','POST',{email:E,password:P});
  const login=(body)=>f.call('/api/v1/auth/login','POST',{email:E,password:P,...body}).then(J);
  const s=(await login({})).body.access_token;
  return {f,mailer,login,s,call:(p,b,tok=s)=>f.call(p,'POST',b,tok===null?undefined:tok).then(J)};
}
async function enrol(c){
  const st=await c.call('/api/v1/auth/mfa/start',{password:P});assert.equal(st.status,200);
  const seed=unb32(st.body.seed_base32);
  const ok=await c.call('/api/v1/auth/mfa/confirm',{code:totpCode(seed,now())});assert.equal(ok.status,200);
  return {seed,codes:ok.body.recovery_codes,start:st.body};
}
test('enrolment needs the password, a valid code and shows recovery codes once; login then requires the factor with replay protection',async t=>{
  const c=await setup(t,'mfa-flow');
  assert.equal((await J(await c.f.call('/api/v1/auth/account','GET',undefined,c.s))).body.mfa.enrolled,false);
  assert.equal((await c.call('/api/v1/auth/mfa/start',{password:'wrong-password-123'})).status,401);
  assert.equal((await c.call('/api/v1/auth/mfa/start',{password:P},null)).status,401,'anonymous refused');
  const st=await c.call('/api/v1/auth/mfa/start',{password:P});assert.equal(st.status,200);
  assert.match(st.body.otpauth_uri,/^otpauth:\/\/totp\//);
  const seed=unb32(st.body.seed_base32);
  assert.equal((await c.call('/api/v1/auth/mfa/confirm',{code:'000000'})).status,401,'wrong code');
  const ok=await c.call('/api/v1/auth/mfa/confirm',{code:totpCode(seed,now())});assert.equal(ok.status,200);
  assert.equal(ok.body.recovery_codes.length,8);
  assert.equal((await c.call('/api/v1/auth/mfa/start',{password:P})).status,409,'cannot re-enrol over a confirmed factor');
  // The seed is sealed at rest and recovery codes are digests only.
  const row=await c.f.db.prepare('SELECT hex(encrypted_seed) h FROM merchant_mfa_factors').first();
  assert.ok(!row.h.toLowerCase().includes(seed.toString('hex')));
  const stored=JSON.stringify((await c.f.db.prepare('SELECT * FROM merchant_mfa_recovery_codes').all()).results);
  for(const code of ok.body.recovery_codes)assert.ok(!stored.includes(code.replace('-','')));
  const acct=(await J(await c.f.call('/api/v1/auth/account','GET',undefined,c.s))).body;
  assert.deepEqual([acct.mfa.enrolled,acct.mfa.recovery_codes_remaining],[true,8]);
  // Login now requires the second factor.
  assert.equal((await c.login({})).body.error,'mfa_required');
  assert.equal((await c.login({code:'123456'})).status,401);
  assert.equal((await c.login({code:'abc'})).status,401);
  const next=totpCode(seed,now()+30);
  const good=await c.login({code:next});assert.equal(good.status,200);assert.ok(good.body.access_token);
  assert.equal((await c.login({code:next})).status,401,'same code cannot be replayed');
  assert.equal((await c.login({code:totpCode(seed,now())})).status,401,'older step rejected after a newer one was used');
  // Guessing is bounded: the per-account login limit applies to second-factor attempts too.
  const codesFirst=ok.body.recovery_codes;
  let limited=false;for(let i=0;i<10&&!limited;i++)limited=(await c.login({code:'654321'})).status===429;
  assert.ok(limited,'wrong codes are rate limited');
  await c.f.db.prepare('DELETE FROM auth_limits').run();
  // Recovery codes are single use.
  const rc=ok.body.recovery_codes[0];
  assert.equal((await c.login({code:rc})).status,200);
  assert.equal((await c.login({code:rc})).status,401,'recovery code reused');
  assert.equal((await c.login({code:ok.body.recovery_codes[1].toLowerCase().replace('-','')})).status,200,'format-insensitive');
  const ev=(await c.f.db.prepare('SELECT event FROM merchant_mfa_events ORDER BY seq').all()).results.map(r=>r.event);
  assert.deepEqual(ev,['mfa_enrolled','mfa_login','recovery_code_login','recovery_code_login']);
  await assert.rejects(()=>c.f.db.prepare("UPDATE merchant_mfa_events SET event='mfa_login'").run(),/immutable/);
});
test('two concurrent logins with one TOTP code produce exactly one session',async t=>{
  const c=await setup(t,'mfa-race');const {seed}=await enrol(c);
  const code=totpCode(seed,now()+30);
  const rs=await Promise.all([c.login({code}),c.login({code}),c.login({code})]);
  assert.equal(rs.filter(r=>r.status===200).length,1);
  assert.equal(await c.f.db.prepare('SELECT COUNT(*) n FROM merchant_mfa_events WHERE event=?').bind('mfa_login').first('n'),1);
});
test('password recovery does not bypass the second factor; disabling needs password and a live code',async t=>{
  const c=await setup(t,'mfa-reset');const {seed,codes}=await enrol(c);
  await J(await c.f.call('/api/v1/auth/recovery/request','POST',{email:E}));
  const token=c.mailer.outbox.at(-1).token;
  assert.equal((await J(await c.f.call('/api/v1/auth/recovery/reset','POST',{token,new_password:P2}))).status,200);
  const after=await c.f.call('/api/v1/auth/login','POST',{email:E,password:P2}).then(J);
  assert.equal(after.body.error,'mfa_required','reset leaves MFA in force');
  const withCode=await c.f.call('/api/v1/auth/login','POST',{email:E,password:P2,code:codes[0]}).then(J);assert.equal(withCode.status,200);
  const tok=withCode.body.access_token;
  assert.equal((await c.call('/api/v1/auth/mfa/disable',{password:'wrong-password-123',code:codes[1]},tok)).status,401);
  assert.equal((await c.call('/api/v1/auth/mfa/disable',{password:P2,code:'111111'},tok)).status,401);
  assert.equal((await c.call('/api/v1/auth/mfa/disable',{password:P2,code:totpCode(seed,now()+30)},tok)).status,200);
  assert.equal(await c.f.db.prepare('SELECT COUNT(*) n FROM merchant_mfa_factors').first('n'),0);
  assert.equal(await c.f.db.prepare('SELECT COUNT(*) n FROM merchant_mfa_recovery_codes').first('n'),0);
  assert.equal((await c.call('/api/v1/auth/mfa/disable',{password:P2,code:'111111'},tok)).status,401,'disabling a factor revokes every session of the account');
  const again=await c.f.call('/api/v1/auth/login','POST',{email:E,password:P2}).then(J);assert.equal(again.status,200);
  assert.equal((await c.call('/api/v1/auth/mfa/disable',{password:P2,code:'111111'},again.body.access_token)).status,409,'not enrolled');
});
test('one account cannot enrol, confirm or disable another account\'s factor; owner/manager are flagged as requiring MFA',async t=>{
  const f=await makeFixture(t,'mfa-iso',{mailer:syntheticMailer()});
  const mk=async(e)=>{await f.call('/api/v1/auth/register','POST',{email:e,password:P});return (await f.call('/api/v1/auth/login','POST',{email:e,password:P}).then(J)).body.access_token;};
  const a=await mk('mfa-a@example.invalid'),b=await mk('mfa-b@example.invalid');
  const st=await f.call('/api/v1/auth/mfa/start','POST',{password:P},a).then(J);assert.equal(st.status,200);
  assert.equal((await f.call('/api/v1/auth/mfa/confirm','POST',{code:totpCode(unb32(st.body.seed_base32),now())},b).then(J)).status,409,'b has no pending factor');
  assert.equal((await f.call('/api/v1/auth/account','GET',undefined,b).then(J)).body.mfa.pending,false);
  assert.equal((await f.call('/api/v1/auth/account','GET',undefined,a).then(J)).body.mfa.pending,true);
  const biz=await f.call('/api/v1/businesses','POST',{name:'MFA Co'},a).then(J);
  if(biz.status===201||biz.status===200)assert.equal((await f.call('/api/v1/auth/account','GET',undefined,a).then(J)).body.mfa.required_for_role,true);
});
