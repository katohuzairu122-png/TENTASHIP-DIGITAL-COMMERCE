// NEW-TDC-04: email verification and password recovery through the real Worker routes and D1. Synthetic mailer only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,sha} from './attendance-fixture.mjs';
import {syntheticMailer,disabledMailer,cloudflareMailer,composeMessage} from './email-d1.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const E='recover-owner@example.invalid',P1='original-synthetic-pass-1',P2='replacement-synthetic-pass-2';
async function setup(t,name,mailer=syntheticMailer()){
  const f=await makeFixture(t,name,{mailer});
  assert.equal((await J(await f.call('/api/v1/auth/register','POST',{email:E,password:P1}))).status,201);
  const login=async p=>J(await f.call('/api/v1/auth/login','POST',{email:E,password:p}));
  return {f,mailer,login};
}
test('verification: authenticated request, fragment link, single use, idempotent state, audit without secrets',async t=>{
  const {f,mailer,login}=await setup(t,'rec-verify');
  const s=(await login(P1)).body.access_token;
  const status=()=>f.call('/api/v1/auth/account','GET',undefined,s).then(J);
  const sb=(await status()).body;assert.deepEqual({email:sb.email,email_verified:sb.email_verified},{email:E,email_verified:false});
  assert.equal((await J(await f.call('/api/v1/auth/verify-email/request','POST',{},undefined))).status,401,'anonymous cannot request');
  const rq=await J(await f.call('/api/v1/auth/verify-email/request','POST',{},s));
  assert.equal(rq.status,200);assert.equal(rq.body.delivery,'synthetic');
  assert.equal(mailer.outbox.length,1);const m=mailer.outbox[0];
  assert.equal(m.to,E);assert.match(m.link,/^https:\/\/tcdc\.invalid\/merchant\/personal#verify=[A-Za-z0-9_-]{43}$/);
  // Only the digest is stored.
  assert.equal(await f.db.prepare('SELECT COUNT(*) n FROM account_challenges WHERE token_hash=?').bind(sha(m.token)).first('n'),1);
  assert.equal(await f.db.prepare('SELECT COUNT(*) n FROM account_challenges WHERE token_hash=?').bind(m.token).first('n'),0);
  // A second request supersedes the first link.
  await f.call('/api/v1/auth/verify-email/request','POST',{},s);const m2=mailer.outbox[1];
  assert.equal((await J(await f.call('/api/v1/auth/verify-email/confirm','POST',{token:m.token}))).status,400,'superseded link rejected');
  assert.equal((await J(await f.call('/api/v1/auth/verify-email/confirm','POST',{token:'x'.repeat(43)}))).status,400,'unknown token');
  assert.equal((await J(await f.call('/api/v1/auth/verify-email/confirm','POST',{token:'short'}))).status,400,'malformed token');
  const ok=await J(await f.call('/api/v1/auth/verify-email/confirm','POST',{token:m2.token}));assert.equal(ok.status,200);assert.equal(ok.body.status,'email_verified');
  assert.equal((await J(await f.call('/api/v1/auth/verify-email/confirm','POST',{token:m2.token}))).status,400,'single use');
  assert.equal((await status()).body.email_verified,true);
  assert.equal((await J(await f.call('/api/v1/auth/verify-email/request','POST',{},s))).body.status,'already_verified');
  assert.equal(mailer.outbox.length,2,'no mail once verified');
  const events=(await f.db.prepare('SELECT event FROM account_security_events ORDER BY seq').all()).results.map(r=>r.event);
  assert.deepEqual(events,['verification_requested','verification_requested','email_verified']);
  assert.ok(!JSON.stringify((await f.db.prepare('SELECT * FROM account_security_events').all()).results).includes(m2.token));
});
test('expired verification links are rejected',async t=>{
  const {f,mailer,login}=await setup(t,'rec-expire');const s=(await login(P1)).body.access_token;
  await f.call('/api/v1/auth/verify-email/request','POST',{},s);
  await f.db.prepare('UPDATE account_challenges SET created_at=created_at-100000,expires_at=expires_at-100000').run();
  assert.equal((await J(await f.call('/api/v1/auth/verify-email/confirm','POST',{token:mailer.outbox[0].token}))).status,400);
  assert.equal(await f.db.prepare('SELECT COUNT(*) n FROM account_verifications').first('n'),0);
});
test('recovery: identical answers for known and unknown addresses; reset is single use, revokes sessions, marks verified',async t=>{
  const {f,mailer,login}=await setup(t,'rec-reset');
  const s1=(await login(P1)).body.access_token,s2=(await login(P1)).body.access_token;
  const ask=e=>f.call('/api/v1/auth/recovery/request','POST',{email:e}).then(J);
  const known=await ask(E),unknown=await ask('nobody@example.invalid');
  assert.deepEqual(known,unknown);assert.equal(known.status,200);
  assert.equal(mailer.outbox.length,1,'mail only for the real account');
  assert.equal((await J(await f.call('/api/v1/auth/recovery/request','POST',{email:'not-an-email'}))).status,400);
  const tok=mailer.outbox[0].token;assert.match(mailer.outbox[0].link,/#recover=/);
  const reset=(token,pw)=>f.call('/api/v1/auth/recovery/reset','POST',{token,new_password:pw}).then(J);
  assert.equal((await reset(tok,'short')).status,400,'weak password rejected and token not consumed');
  assert.equal((await reset('y'.repeat(43),P2)).status,400,'unknown token');
  // A verification token cannot be used as a reset token.
  await f.call('/api/v1/auth/verify-email/request','POST',{},s1);
  assert.equal((await reset(mailer.outbox[1].token,P2)).status,400,'purpose is enforced');
  const ok=await reset(tok,P2);assert.equal(ok.status,200);assert.equal(ok.body.sessions_revoked,true);
  assert.equal((await reset(tok,'another-synthetic-pass-3')).status,400,'single use');
  for(const s of [s1,s2])assert.equal((await J(await f.call('/api/v1/auth/account','GET',undefined,s))).status,401,'sessions revoked');
  assert.equal((await login(P1)).status,401);assert.equal((await login(P2)).status,200);
  const s3=(await login(P2)).body.access_token;assert.equal((await J(await f.call('/api/v1/auth/account','GET',undefined,s3))).body.email_verified,true);
  assert.equal(await f.db.prepare('SELECT COUNT(*) n FROM account_challenges WHERE consumed_at IS NULL').first('n'),0,'every open challenge closed');
  assert.deepEqual((await f.db.prepare("SELECT event FROM account_security_events WHERE event IN ('recovery_requested','password_reset') ORDER BY seq").all()).results.map(r=>r.event),['recovery_requested','password_reset']);
});
test('a newer recovery request supersedes the older link; expiry and racing resets leave exactly one winner',async t=>{
  const {f,mailer}=await setup(t,'rec-race');
  const ask=()=>f.call('/api/v1/auth/recovery/request','POST',{email:E}).then(J);
  await ask();await ask();const [a,b]=mailer.outbox.map(m=>m.token);
  const reset=(token,pw)=>f.call('/api/v1/auth/recovery/reset','POST',{token,new_password:pw}).then(J);
  assert.equal((await reset(a,P2)).status,400,'older link superseded');
  const rs=await Promise.all([reset(b,P2),reset(b,'racing-synthetic-pass-4')]);
  assert.deepEqual(rs.map(r=>r.status).sort(),[200,400]);
  await ask();await f.db.prepare('UPDATE account_challenges SET created_at=created_at-5000,expires_at=expires_at-5000 WHERE consumed_at IS NULL').run();
  assert.equal((await reset(mailer.outbox[2].token,'late-synthetic-pass-5')).status,400,'expired');
});
test('rate limits cover recovery requests and are shared by known and unknown addresses',async t=>{
  const {f}=await setup(t,'rec-rate');
  const ask=e=>f.call('/api/v1/auth/recovery/request','POST',{email:e}).then(J);
  const codes=[];for(let i=0;i<5;i++)codes.push((await ask(i%2?'nobody@example.invalid':E)).status);
  // 3 per account digest; the unknown address has its own bucket and so also answers 200 first times.
  const known=[];for(let i=0;i<5;i++)known.push((await ask(E)).status);
  assert.ok(known.includes(429),'account bucket limits repeated requests: '+known);
  const unknown=[];for(let i=0;i<5;i++)unknown.push((await ask('ghost@example.invalid')).status);
  assert.ok(unknown.includes(429),'unknown address limited identically: '+unknown);
});
test('disabled delivery (default) never sends and never reveals; adapters validate their inputs',async t=>{
  const {f}=await setup(t,'rec-disabled',disabledMailer);
  const r=await J(await f.call('/api/v1/auth/recovery/request','POST',{email:E}));assert.equal(r.status,200);assert.equal(r.body.status,'accepted');
  assert.equal(await f.db.prepare("SELECT delivery d FROM account_security_events WHERE event='recovery_requested'").first('d'),'disabled');
  // A failing provider never changes the response.
  const failing=await makeFixture(t,'rec-fail',{mailer:{mode:'provider',async send(){throw Error('provider down');}}});
  await failing.call('/api/v1/auth/register','POST',{email:E,password:P1});
  assert.equal((await J(await failing.call('/api/v1/auth/recovery/request','POST',{email:E}))).status,200);
  assert.throws(()=>cloudflareMailer({},{from:'a@b.cc',baseUrl:'https://x.example'}),/mailer_misconfigured/);
  assert.throws(()=>cloudflareMailer({send(){}},{from:'a@b.cc',baseUrl:'http://insecure.example'}),/invalid_mail_message/);
  let sent;const cm=cloudflareMailer({async send(x){sent=x;}},{from:'no-reply@x.example',baseUrl:'https://x.example'});
  await cm.send({to:E,purpose:'reset_password',token:'A'.repeat(43),expires_at:Math.floor(Date.now()/1000)+1800});
  assert.equal(sent.to,E);assert.match(sent.text,/https:\/\/x\.example\/merchant\/personal#recover=/);
  assert.throws(()=>composeMessage('https://x.example',{to:E,purpose:'other',token:'A'.repeat(43),expires_at:1}),/invalid_mail_message/);
});
test('security events are immutable and a quarantined restore refuses recovery',async t=>{
  const {f,mailer}=await setup(t,'rec-immutable');
  await f.call('/api/v1/auth/recovery/request','POST',{email:E});
  await assert.rejects(f.db.prepare("UPDATE account_security_events SET event='password_reset'").run(),/immutable account security event/);
  await assert.rejects(f.db.prepare('DELETE FROM account_security_events').run(),/immutable account security event/);
  await f.db.prepare("INSERT INTO system_metadata VALUES ('restore_quarantine','1')").run();
  assert.equal((await J(await f.call('/api/v1/auth/recovery/reset','POST',{token:mailer.outbox[0].token,new_password:P2}))).status>=400,true);
  assert.equal(await f.db.prepare('SELECT COUNT(*) n FROM account_verifications').first('n'),0);
});
test('recovery timing: delivery is deferred past the response and unknown addresses never reach the mailer',async t=>{
  let release,calls=0;const gate=new Promise(r=>{release=r;});const pending=[];
  const slow={mode:'provider',async send(){calls++;await gate;return {delivered:true};}};
  const f=await makeFixture(t,'rec-defer',{mailer:slow,defer:p=>pending.push(p)});
  await f.call('/api/v1/auth/register','POST',{email:E,password:P1});
  const registration=pending.splice(0); // TCDC-EMAIL-01: a provider mailer also schedules the registration verification email (one delivery)
  assert.equal(registration.length,1);
  const t0=Date.now();
  const known=await J(await f.call('/api/v1/auth/recovery/request','POST',{email:E}));
  const unknown=await J(await f.call('/api/v1/auth/recovery/request','POST',{email:'nobody@example.invalid'}));
  assert.deepEqual(known,unknown,'identical response');
  assert.equal(pending.length,1,'only a known account schedules delivery');
  assert.ok(Date.now()-t0<5000,'response did not wait on the blocked provider');
  release();await Promise.all([...registration,...pending]);assert.equal(calls,2,'one registration verification plus one recovery delivery');
  assert.equal(await f.db.prepare("SELECT COUNT(*) n FROM account_security_events WHERE event='recovery_requested'").first('n'),1,'unknown address writes nothing');
});
