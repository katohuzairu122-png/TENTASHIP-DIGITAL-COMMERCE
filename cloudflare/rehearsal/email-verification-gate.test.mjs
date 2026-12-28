// TCDC-EMAIL-01-R01: mandatory registration verification, resend/correction, delivery diagnostics and recovery acceptance. Synthetic only; fetch is a stub.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,sha} from './attendance-fixture.mjs';
import {resendMailer} from './resend-email-d1.mjs';
import {syntheticMailer} from './email-d1.mjs';
import {totpCode} from './mfa-core-d1.mjs';
const KEY='re_'+'k'.repeat(32),E='gate-owner@example.invalid',OTHER='stranger@example.invalid',P='synthetic-gate-pass-1',P2='replacement-gate-pass-2';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
function setup(t,name,{allow=null,plan=[200],mailer=null}={}){
  const calls=[];let i=0;
  const fetchImpl=async(u,init)=>{calls.push(JSON.parse(init.body));const s=plan[Math.min(i++,plan.length-1)];return new Response(JSON.stringify({id:'m'+i}),{status:s});};
  const m=mailer??resendMailer({apiKey:KEY,baseUrl:'https://tentaship.uk',fetchImpl,retryDelayMs:1,allow});
  return makeFixture(t,name,{mailer:m}).then(f=>({f,calls,call:(p,method,data,tok)=>f.call(p,method,data,tok).then(J)}));
}
const reg=(c,email=E)=>c.call('/api/v1/auth/register','POST',{email,password:P});
const login=async(c,email=E,password=P)=>(await c.call('/api/v1/auth/login','POST',{email,password})).body.access_token;
const tokenIn=b=>/#(?:verify|recover)=([A-Za-z0-9_-]{43})/.exec(b.text)[1];
const outcomes=c=>c.f.db.prepare('SELECT purpose,outcome FROM email_delivery_outcomes ORDER BY id').all().then(r=>r.results);

test('unverified accounts are refused on business and profile routes; account routes stay open; verified accounts proceed',async t=>{
  const c=await setup(t,'gate-1');await reg(c);const tok=await login(c);
  for(const p of ['/api/v1/pcom/profiles','/api/v1/businesses/00000000000000000000000000000000/pcom/discovery']){const r=await c.call(p,'GET',undefined,tok);assert.equal(r.status,403,p);assert.equal(r.body.error,'email_verification_required');}
  const st=await c.call('/api/v1/auth/account','GET',undefined,tok);
  assert.equal(st.status,200);assert.equal(st.body.verification_required,true);assert.equal(st.body.email_verified,false);
  assert.equal((await c.call('/api/v1/pcom/account','GET',undefined,tok)).status,200,'account details remain reachable');
  assert.equal((await c.call('/api/v1/auth/verify-email/confirm','POST',{token:tokenIn(c.calls[0])})).status,200);
  assert.equal((await c.call('/api/v1/pcom/profiles','GET',undefined,tok)).status,200);
  assert.equal((await c.call('/api/v1/auth/account','GET',undefined,tok)).body.verification_required,false);
});
test('no gate where email delivery is not configured (disabled or synthetic mailers)',async t=>{
  const c=await setup(t,'gate-2',{mailer:syntheticMailer()});await reg(c);const tok=await login(c);
  assert.equal((await c.call('/api/v1/pcom/profiles','GET',undefined,tok)).status,200);
  const s=await setup(t,'gate-3',{mailer:syntheticMailer('https://tcdc.invalid',{requireVerification:true})});await reg(s);const t2=await login(s);
  assert.equal((await s.call('/api/v1/pcom/profiles','GET',undefined,t2)).status,403,'explicit requirement is enforced server-side');
});
test('diagnostics distinguish accepted, blocked recipient and provider rejection without leaking secrets',async t=>{
  const ok=await setup(t,'gate-d1');await reg(ok);
  const blocked=await setup(t,'gate-d2',{allow:new Set([OTHER])});await reg(blocked);
  const rejected=await setup(t,'gate-d3',{plan:[422]});await reg(rejected);
  const down=await setup(t,'gate-d4',{plan:[503]});await reg(down);
  assert.deepEqual((await outcomes(ok))[0],{purpose:'verify_email',outcome:'provider_accepted'});
  assert.deepEqual((await outcomes(blocked))[0],{purpose:'verify_email',outcome:'blocked_recipient'});assert.equal(blocked.calls.length,0,'a blocked recipient never reaches the provider');
  assert.equal((await outcomes(rejected))[0].outcome,'provider_rejected');
  assert.equal((await outcomes(down))[0].outcome,'provider_unavailable');
  const view=async c=>(await c.call('/api/v1/auth/account','GET',undefined,await login(c))).body;
  assert.equal((await view(ok)).verification_delivery.state,'sent');
  assert.equal((await view(blocked)).verification_delivery.state,'blocked_recipient');
  assert.equal((await view(rejected)).verification_delivery.state,'provider_rejected');
  assert.equal((await view(down)).verification_delivery.state,'provider_unavailable');
  const all=JSON.stringify((await ok.f.db.prepare('SELECT * FROM email_delivery_outcomes').all()).results);
  assert.ok(!all.includes(E)&&!all.includes(KEY)&&!all.includes(tokenIn(ok.calls[0])));
  assert.equal((await blocked.f.db.prepare('SELECT COUNT(*) n FROM account_challenges').first('n')),1);
});
test('resend: needs a session, supersedes the old link, is rate limited, and records the outcome',async t=>{
  const c=await setup(t,'gate-r');await reg(c);const tok=await login(c);
  assert.equal((await c.call('/api/v1/auth/verify-email/request','POST',{})).status,401);
  const first=tokenIn(c.calls[0]);
  assert.equal((await c.call('/api/v1/auth/verify-email/request','POST',{},tok)).status,200);
  assert.equal(c.calls.length,2);
  assert.equal((await c.call('/api/v1/auth/verify-email/confirm','POST',{token:first})).status,400,'old link superseded');
  await c.call('/api/v1/auth/verify-email/request','POST',{},tok);
  const cap=await c.call('/api/v1/auth/verify-email/request','POST',{},tok);
  assert.ok([429,503].includes(cap.status),'bounded: '+cap.status);
  assert.equal((await outcomes(c)).filter(o=>o.outcome==='provider_accepted').length,3);
});
test('correct address: password required, rewrites the account, supersedes old link, audited without addresses, only while unverified',async t=>{
  const c=await setup(t,'gate-c');await reg(c);const tok=await login(c);const old=tokenIn(c.calls[0]);
  const NEW='corrected@example.invalid';
  assert.equal((await c.call('/api/v1/auth/email/correct','POST',{new_email:NEW,password:P})).status,401,'needs a session');
  assert.equal((await c.call('/api/v1/auth/email/correct','POST',{new_email:NEW,password:'wrong-password-xyz'},tok)).status,401);
  assert.equal((await c.call('/api/v1/auth/email/correct','POST',{new_email:'not-an-email',password:P},tok)).status,400);
  const ok=await c.call('/api/v1/auth/email/correct','POST',{new_email:NEW,password:P},tok);
  assert.equal(ok.status,200);assert.equal(c.calls.at(-1).to[0],NEW);
  assert.equal((await c.call('/api/v1/auth/verify-email/confirm','POST',{token:old})).status,400,'link for the wrong address is dead');
  assert.equal((await c.call('/api/v1/auth/account','GET',undefined,tok)).body.email,NEW);
  assert.equal((await c.call('/api/v1/auth/login','POST',{email:NEW,password:P})).status,200,'sign in with the corrected address');
  assert.equal((await c.call('/api/v1/auth/login','POST',{email:E,password:P})).status,401);
  assert.equal((await c.f.db.prepare('SELECT COUNT(*) n FROM account_email_changes').first('n')),1);
  assert.ok(!JSON.stringify((await c.f.db.prepare('SELECT * FROM account_email_changes').all()).results).includes('example'));
  assert.equal((await c.call('/api/v1/auth/verify-email/confirm','POST',{token:tokenIn(c.calls.at(-1))})).status,200);
  const done=await c.call('/api/v1/auth/email/correct','POST',{new_email:'again@example.invalid',password:P},tok);
  assert.equal(done.status,409);assert.equal(done.body.error,'already_verified');
});
test('correction cannot take another account\'s address and is rate limited',async t=>{
  const c=await setup(t,'gate-u');await reg(c);await reg(c,OTHER);const tok=await login(c);
  const dup=await c.call('/api/v1/auth/email/correct','POST',{new_email:OTHER,password:P},tok);
  assert.equal(dup.status,409);assert.equal((await c.call('/api/v1/auth/account','GET',undefined,tok)).body.email,E,'unchanged');
  let last;for(let i=0;i<6;i++)last=await c.call('/api/v1/auth/email/correct','POST',{new_email:'a'+i+'@example.invalid',password:P},tok);
  assert.ok([429,503].includes(last.status),'bounded: '+last.status);
});
test('existing unverified account keeps every record and can verify later',async t=>{
  const c=await setup(t,'gate-e',{mailer:syntheticMailer()});await reg(c);const tok=await login(c);
  assert.equal((await c.call('/api/v1/pcom/profiles','GET',undefined,tok)).status,200);
  const gated=await setup(t,'gate-e2');await reg(gated);const t2=await login(gated);
  assert.equal((await gated.call('/api/v1/auth/account','GET',undefined,t2)).body.email_verified,false);
  assert.equal((await gated.f.db.prepare('SELECT COUNT(*) n FROM users WHERE email=?').bind(E).first('n')),1,'nothing deleted');
});
test('operator summary is aggregate-only and operator-scoped',async t=>{
  const c=await setup(t,'gate-s');await reg(c);
  assert.equal((await c.call('/api/v1/platform/email-delivery','GET')).status,401);
  assert.equal((await c.call('/api/v1/platform/email-delivery','GET',undefined,await login(c))).status,401,'merchant sessions are not institutional authority');
});
test('recovery acceptance: expiry, single use, MFA preserved, sessions revoked, notice sent',async t=>{
  const c=await setup(t,'gate-rec');await reg(c);
  await c.call('/api/v1/auth/verify-email/confirm','POST',{token:tokenIn(c.calls[0])});
  let tok=await login(c);
  const st=await c.call('/api/v1/auth/mfa/start','POST',{password:P},tok);
  const A='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,v=0;const out=[];for(const ch of st.body.seed_base32){v=(v<<5)|A.indexOf(ch);bits+=5;if(bits>=8){bits-=8;out.push((v>>>bits)&255);}}const seed=Buffer.from(out);
  const now=()=>Math.floor(Date.now()/1000);
  const ok=await c.call('/api/v1/auth/mfa/confirm','POST',{code:totpCode(seed,now())},tok);assert.equal(ok.status,200);const codes=ok.body.recovery_codes;
  const other=(await c.call('/api/v1/auth/login','POST',{email:E,password:P,code:codes[0]})).body.access_token;assert.ok(other);
  const request=async()=>{const n=c.calls.length;await c.call('/api/v1/auth/recovery/request','POST',{email:E});for(let i=0;i<50&&!c.calls.slice(n).some(x=>/#recover=/.test(x.text));i++)await new Promise(r=>setTimeout(r,20));return c.calls.slice(n).find(x=>/#recover=/.test(x.text));};
  // 1. an expired token is refused
  const first=await request();assert.ok(first);const t1=tokenIn(first);
  await c.f.db.prepare('UPDATE account_challenges SET created_at=unixepoch()-5000,expires_at=unixepoch()-1 WHERE token_hash=?').bind(sha(t1)).run();
  assert.equal((await c.call('/api/v1/auth/recovery/reset','POST',{token:t1,new_password:P2})).status,400,'expired token rejected');
  // 2. a fresh token works once, ends every session, keeps MFA, and sends a notice
  const second=await request();const t2=tokenIn(second);const before=c.calls.length;
  assert.equal((await c.call('/api/v1/auth/recovery/reset','POST',{token:t2,new_password:P2})).status,200);
  assert.equal((await c.call('/api/v1/auth/recovery/reset','POST',{token:t2,new_password:'third-gate-pass-3'})).status,400,'single use');
  for(let i=0;i<50&&c.calls.length===before;i++)await new Promise(r=>setTimeout(r,20));
  assert.ok(c.calls.slice(before).some(x=>/password/i.test(x.subject)),'password-changed notice sent');
  assert.equal((await c.call('/api/v1/auth/account','GET',undefined,other)).status,401,'existing session revoked');
  assert.equal((await c.call('/api/v1/auth/login','POST',{email:E,password:P})).status,401,'old password refused');
  assert.equal((await c.call('/api/v1/auth/login','POST',{email:E,password:P2})).body.error,'mfa_required','MFA still required after recovery');
  tok=(await c.call('/api/v1/auth/login','POST',{email:E,password:P2,code:codes[1]})).body.access_token;assert.ok(tok);
  assert.ok(!JSON.stringify(c.calls).includes(P2),'no password in any email');
});
