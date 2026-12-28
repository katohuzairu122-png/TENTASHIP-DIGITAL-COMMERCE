// TCDC-EMAIL-01: Resend adapter and the account-email flows. Synthetic accounts only; no network (fetch is a stub), no real key.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture} from './attendance-fixture.mjs';
import {resendMailer,resendMailerFromEnv,RESEND_ENDPOINT,RESEND_FROM} from './resend-email-d1.mjs';
import {totpCode} from './mfa-core-d1.mjs';
import {DAILY,PER_ACCOUNT_DAILY} from './email-budget-d1.mjs';
const KEY='re_'+'k'.repeat(32),BASE='https://tentaship.uk',E='mail-owner@example.invalid',P='synthetic-mail-pass-1',P2='replacement-synthetic-pass-2';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
function stub(plan=[200]){
  const calls=[];let i=0;
  const fetchImpl=async(url,init)=>{calls.push({url,init});const s=plan[Math.min(i++,plan.length-1)];if(s==='throw')throw new Error('network '+KEY);if(s==='hang')return new Promise((_,rej)=>init.signal.addEventListener('abort',()=>rej(new Error('aborted'))));return new Response('{"message":"'+KEY+'"}',{status:s});};
  return {fetchImpl,calls};
}
const mk=(plan,o={})=>{const s=stub(plan);const logs=[];const m=resendMailer({apiKey:KEY,baseUrl:BASE,fetchImpl:s.fetchImpl,retryDelayMs:1,log:e=>logs.push(e),...o});return {m,logs,...s};};
const TOKEN='T'.repeat(43);
test('request shape: fixed endpoint and sender, text only, key only in the Authorization header, idempotency key present',async()=>{
  const {m,calls}=mk([200]);
  const r=await m.send({to:'Person@Example.INVALID',purpose:'verify_email',token:TOKEN,expires_at:Math.floor(Date.now()/1000)+3600});
  assert.equal(r.delivered,true);assert.equal(calls.length,1);
  const c=calls[0],body=JSON.parse(c.init.body);
  assert.equal(c.url,RESEND_ENDPOINT);assert.equal(c.init.method,'POST');
  assert.deepEqual(Object.keys(body).sort(),['from','subject','tags','text','to']);
  assert.equal(body.from,RESEND_FROM);assert.deepEqual(body.to,['person@example.invalid']);
  assert.ok(!('html' in body)&&!('headers' in body)&&!('attachments' in body)&&!('bcc' in body)&&!('cc' in body),'text only, no tracking surface');
  assert.match(body.text,/https:\/\/tentaship\.uk\/merchant\/personal#verify=/);
  assert.equal(c.init.headers.Authorization,'Bearer '+KEY);
  assert.ok(/^[a-f0-9]{64}$/.test(c.init.headers['Idempotency-Key']));assert.ok(!c.init.headers['Idempotency-Key'].includes(TOKEN));
  assert.ok(!c.url.includes(KEY)&&!c.init.body.includes(KEY)&&!JSON.stringify(Object.entries(c.init.headers).filter(([k])=>k!=='Authorization')).includes(KEY),'key only in Authorization');
  assert.equal(c.init.redirect,'manual');
});
test('notices carry no token, no action link, and tell the person never to share codes',async()=>{
  const {m,calls}=mk([200]);
  for(const purpose of ['password_changed','password_reset_done','mfa_disabled','recovery_codes_regenerated']){
    assert.equal((await m.send({to:'a@example.invalid',purpose})).delivered,true);
  }
  for(const c of calls){const t=JSON.parse(c.init.body).text;assert.ok(!/#(verify|recover)=/.test(t));assert.match(t,/no action is needed/);assert.match(t,/never ask you for your password/);}
});
test('status handling: 429 no retry; 401/403 trips the breaker; 4xx rejected once; 5xx retried once with the same idempotency key; secrets never leak',async()=>{
  let x=mk([429]);let r=await x.m.send({to:'a@example.invalid',purpose:'password_changed'});assert.deepEqual([r.delivered,r.reason,x.calls.length],[false,'provider_rate_limited',1]);
  x=mk([422]);r=await x.m.send({to:'a@example.invalid',purpose:'password_changed'});assert.deepEqual([r.reason,x.calls.length],['provider_rejected',1]);
  x=mk([401,200]);r=await x.m.send({to:'a@example.invalid',purpose:'password_changed'});assert.equal(r.reason,'provider_credential_rejected');
  r=await x.m.send({to:'a@example.invalid',purpose:'password_changed'});assert.deepEqual([r.reason,x.calls.length],['provider_paused',1],'breaker open: no further requests');
  x=mk([500,200]);r=await x.m.send({to:'a@example.invalid',purpose:'verify_email',token:TOKEN,expires_at:Math.floor(Date.now()/1000)+60});
  assert.deepEqual([r.delivered,x.calls.length],[true,2]);assert.equal(x.calls[0].init.headers['Idempotency-Key'],x.calls[1].init.headers['Idempotency-Key']);
  x=mk(['throw','throw']);r=await x.m.send({to:'a@example.invalid',purpose:'password_changed'});assert.deepEqual([r.reason,x.calls.length],['provider_unreachable',2]);
  x=mk([409]);r=await x.m.send({to:'a@example.invalid',purpose:'password_changed'});assert.equal(r.reason,'idempotency_conflict');
  for(const t of [x,mk(['throw','throw'])]){assert.ok(!JSON.stringify(t.logs).includes(KEY)&&!JSON.stringify(t.logs).includes('example.invalid')&&!JSON.stringify(t.logs).includes(TOKEN));}
});
test('timeouts are bounded and breaker opens after repeated provider failure',async()=>{
  const x=mk(['hang','hang'],{timeoutMs:500});const t0=Date.now();const r=await x.m.send({to:'a@example.invalid',purpose:'password_changed'});
  assert.equal(r.reason,'provider_unreachable');assert.ok(Date.now()-t0<2500);
  const y=mk([503]);for(let i=0;i<5;i++)await y.m.send({to:'a@example.invalid',purpose:'password_changed'});
  const before=y.calls.length;assert.equal((await y.m.send({to:'a@example.invalid',purpose:'password_changed'})).reason,'provider_paused');assert.equal(y.calls.length,before);
});
test('recipient validation blocks header injection; allow-list blocks other addresses',async()=>{
  const x=mk([200],{allow:new Set(['ok@example.invalid'])});
  for(const bad of ['a@b.cd\r\nBcc: v@x.zz','a@b.cd,evil@x.zz','<a@b.cd>','','a b@c.de',null,'a@b'])assert.equal((await x.m.send({to:bad,purpose:'password_changed'})).delivered,false);
  assert.equal((await x.m.send({to:'other@example.invalid',purpose:'password_changed'})).reason,'recipient_not_allowed');
  assert.equal((await x.m.send({to:'OK@example.invalid',purpose:'password_changed'})).delivered,true);
  assert.equal((await x.m.send({to:'ok@example.invalid',purpose:'x'.repeat(60)})).delivered,false);
  assert.equal(x.calls.length,1);
});
test('misconfiguration is refused (shape of key, sender, origin, timeout)',()=>{
  const base={apiKey:KEY,baseUrl:BASE,fetchImpl:async()=>new Response('{}')};
  for(const bad of [{apiKey:'sk_live_'+'x'.repeat(30)},{apiKey:'re_short'},{apiKey:undefined},{apiKey:KEY+' '},{from:'Other <accounts@mail.tentaship.uk>'},{from:'Tentaship Commerce <accounts@evil.example>'},{baseUrl:'http://tentaship.uk'},{baseUrl:'tentaship.uk'},{timeoutMs:60000},{allow:['x']}])
    assert.throws(()=>resendMailer({...base,...bad}),/resend_misconfigured|invalid_mail_message/);
  assert.doesNotThrow(()=>resendMailer(base));
});
test('Worker configuration: production public, staging with Access list, and every mismatch refused',()=>{
  const prod={TCDC_ENVIRONMENT:'production',TCDC_RUNTIME:'public-production-v1',TCDC_PUBLIC_ORIGIN:BASE,TCDC_EMAIL_FROM:RESEND_FROM,TCDC_RESEND_API_KEY:KEY};
  const m=resendMailerFromEnv(prod,null,{fetchImpl:async()=>new Response('{}')});assert.equal(m.mode,'provider');
  const access={host:'commerce-staging.tentaship.com',emails:new Set(['Owner@Example.invalid'])};
  const stg={TCDC_ENVIRONMENT:'staging',TCDC_RUNTIME:'restricted-staging-v1',TCDC_PUBLIC_ORIGIN:'https://commerce-staging.tentaship.com',TCDC_EMAIL_FROM:RESEND_FROM,TCDC_RESEND_API_KEY:KEY};
  assert.doesNotThrow(()=>resendMailerFromEnv(stg,access));
  for(const [env,acc] of [[{...prod,TCDC_PUBLIC_ORIGIN:'https://tentaship.com'},null],[{...prod,TCDC_EMAIL_FROM:'x@y.zz'},null],[{...prod,TCDC_RESEND_API_KEY:undefined},null],[{...prod,TCDC_RESEND_API_KEY:'nope'},null],
    [{...prod,TCDC_RUNTIME:'restricted-production-v1'},null],[{...prod,TCDC_ENVIRONMENT:'test'},null],[stg,null],[{...stg,TCDC_PUBLIC_ORIGIN:BASE},access],[{...stg,TCDC_RUNTIME:'public-production-v1'},access]])
    assert.throws(()=>resendMailerFromEnv(env,acc),/resend_misconfigured/);
});
test('staging only delivers to the Access allow-list',async()=>{
  const access={host:'commerce-staging.tentaship.com',emails:new Set(['owner@example.invalid'])};
  const s=stub([200]);
  const m=resendMailerFromEnv({TCDC_ENVIRONMENT:'staging',TCDC_RUNTIME:'restricted-staging-v1',TCDC_PUBLIC_ORIGIN:'https://commerce-staging.tentaship.com',TCDC_EMAIL_FROM:RESEND_FROM,TCDC_RESEND_API_KEY:KEY},access,{fetchImpl:s.fetchImpl});
  assert.equal((await m.send({to:'stranger@example.invalid',purpose:'password_changed'})).reason,'recipient_not_allowed');assert.equal(s.calls.length,0);
  assert.equal((await m.send({to:'OWNER@example.invalid',purpose:'password_changed'})).delivered,true);
});

// ---------- through the real Worker routes and D1 ----------
async function setup(t,name,plan=[200]){
  const s=mk(plan);const f=await makeFixture(t,name,{mailer:s.m});
  const sent=()=>s.calls.map(c=>JSON.parse(c.init.body));
  return {f,s,sent,call:(p,method,data,tok)=>f.call(p,method,data,tok).then(J)};
}
const link=b=>/#(verify|recover)=([A-Za-z0-9_-]{43})/.exec(b.text);
test('registration sends exactly one verification email, response unchanged, link verifies the address',async t=>{
  const c=await setup(t,'em-reg');
  const r=await c.call('/api/v1/auth/register','POST',{email:E,password:P});
  assert.equal(r.status,201);assert.deepEqual(Object.keys(r.body).sort(),['email','id']);
  assert.equal(c.sent().length,1);assert.deepEqual(c.sent()[0].to,[E]);
  const m=link(c.sent()[0]);assert.equal(m[1],'verify');
  assert.equal((await c.call('/api/v1/auth/verify-email/confirm','POST',{token:m[2]})).status,200);
  assert.equal(await c.f.db.prepare("SELECT COUNT(*) n FROM account_verifications").first('n'),1);
  assert.equal((await c.call('/api/v1/auth/verify-email/confirm','POST',{token:m[2]})).status,400,'single use');
  assert.equal((await c.call('/api/v1/auth/register','POST',{email:E,password:P})).status,409);assert.equal(c.sent().length,1,'a duplicate registration sends nothing');
});
test('provider failure never changes registration, recovery or notice responses',async t=>{
  const c=await setup(t,'em-fail',[500]);
  assert.equal((await c.call('/api/v1/auth/register','POST',{email:E,password:P})).status,201);
  const rec=await c.call('/api/v1/auth/recovery/request','POST',{email:E});assert.deepEqual([rec.status,rec.body],[200,{status:'accepted'}]);
});
test('recovery: identical response for known, unknown and capped addresses; unknown/capped send nothing; reset sets password, ends sessions and sends a notice',async t=>{
  const c=await setup(t,'em-rec');
  await c.call('/api/v1/auth/register','POST',{email:E,password:P});const before=c.sent().length;
  const known=await c.call('/api/v1/auth/recovery/request','POST',{email:E});
  const unknown=await c.call('/api/v1/auth/recovery/request','POST',{email:'nobody@example.invalid'});
  assert.deepEqual(known,unknown);assert.equal(c.sent().length,before+1);
  const tok=link(c.sent().at(-1))[2];assert.equal(link(c.sent().at(-1))[1],'recover');
  const s0=(await c.call('/api/v1/auth/login','POST',{email:E,password:P})).body.access_token;
  assert.equal((await c.call('/api/v1/auth/recovery/reset','POST',{token:tok,new_password:P2})).status,200);
  const notice=c.sent().at(-1);assert.match(notice.subject,/password was reset/);assert.ok(!/#(verify|recover)=/.test(notice.text));assert.ok(!notice.text.includes(P2)&&!notice.text.includes(tok));
  assert.equal((await c.call('/api/v1/auth/account','GET',undefined,s0)).status,401,'sessions ended');
  assert.equal((await c.call('/api/v1/auth/recovery/reset','POST',{token:tok,new_password:P})).status,400,'reset token single use');
});
test('password change sends a notice only on success; wrong current password sends nothing',async t=>{
  const c=await setup(t,'em-pw');
  await c.call('/api/v1/auth/register','POST',{email:E,password:P});const base=c.sent().length;
  const tok=(await c.call('/api/v1/auth/login','POST',{email:E,password:P})).body.access_token;
  assert.equal((await c.call('/api/v1/auth/password','POST',{current_password:'wrong-password-123',new_password:P2},tok)).status,401);assert.equal(c.sent().length,base);
  assert.equal((await c.call('/api/v1/auth/password','POST',{current_password:P,new_password:P2},tok)).status,200);
  assert.equal(c.sent().length,base+1);const n=c.sent().at(-1);assert.deepEqual(n.to,[E]);assert.match(n.subject,/password was changed/);assert.ok(!n.text.includes(P)&&!n.text.includes(P2));
});
test('MFA stays in force after recovery; MFA disable and recovery-code regeneration send notices that contain no codes',async t=>{
  const c=await setup(t,'em-mfa');
  await c.call('/api/v1/auth/register','POST',{email:E,password:P});
  let tok=(await c.call('/api/v1/auth/login','POST',{email:E,password:P})).body.access_token;
  const st=await c.call('/api/v1/auth/mfa/start','POST',{password:P},tok);
  const A='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,v=0;const out=[];for(const ch of st.body.seed_base32){v=(v<<5)|A.indexOf(ch);bits+=5;if(bits>=8){bits-=8;out.push((v>>>bits)&255);}}const seed=Buffer.from(out);
  const now=()=>Math.floor(Date.now()/1000);
  const ok=await c.call('/api/v1/auth/mfa/confirm','POST',{code:totpCode(seed,now())},tok);const codes=ok.body.recovery_codes;
  // password recovery by email does not bypass the factor
  await c.call('/api/v1/auth/recovery/request','POST',{email:E});const rt=link(c.sent().filter(b=>/Reset/.test(b.subject)).at(-1))[2];
  assert.equal((await c.call('/api/v1/auth/recovery/reset','POST',{token:rt,new_password:P2})).status,200);
  assert.equal((await c.call('/api/v1/auth/login','POST',{email:E,password:P2})).body.error,'mfa_required');
  tok=(await c.call('/api/v1/auth/login','POST',{email:E,password:P2,code:codes[0]})).body.access_token;
  const n0=c.sent().length;
  const reg=await c.call('/api/v1/auth/mfa/recovery-codes','POST',{password:P2,code:totpCode(seed,now()+30)},tok);assert.equal(reg.status,200);
  assert.equal(c.sent().length,n0+1);const n1=c.sent().at(-1);assert.match(n1.subject,/recovery codes/);for(const x of [...reg.body.recovery_codes,...codes])assert.ok(!n1.text.includes(x));
  tok=(await c.call('/api/v1/auth/login','POST',{email:E,password:P2,code:reg.body.recovery_codes[0]})).body.access_token;
  const dis=await c.call('/api/v1/auth/mfa/disable','POST',{password:P2,code:reg.body.recovery_codes[1]},tok);assert.equal(dis.status,200);
  assert.match(c.sent().at(-1).subject,/Two-step verification was turned off/);
});
test('budgets: verification stops before recovery; per-account daily cap; caps never change the recovery response',async t=>{
  const c=await setup(t,'em-budget');
  await c.call('/api/v1/auth/register','POST',{email:E,password:P});
  const uid=await c.f.db.prepare('SELECT id FROM users WHERE email=?').bind(E).first('id');
  const others=[];for(let i=0;i<DAILY.recovery;i++){const id='u'+String(i).padStart(31,'0');others.push(c.f.db.prepare("INSERT INTO users VALUES (?,?,?,unixepoch())").bind(id,'bulk'+i+'@example.invalid','x'),c.f.db.prepare("INSERT INTO account_security_events(user_id,event,delivery,created_at) VALUES (?,'recovery_requested','provider',unixepoch())").bind(id));}
  // fill to just under the verification tier
  await c.f.db.batch(others.slice(0,2*DAILY.verify));
  const tok=(await c.call('/api/v1/auth/login','POST',{email:E,password:P})).body.access_token;
  const n0=c.sent().length;
  const v=await c.call('/api/v1/auth/verify-email/request','POST',{},tok);assert.equal(v.status,503);assert.equal(v.body.error,'email_temporarily_unavailable');assert.equal(c.sent().length,n0);
  const r1=await c.call('/api/v1/auth/recovery/request','POST',{email:E});assert.equal(r1.status,200);assert.equal(c.sent().length,n0+1,'recovery still has its reserve');
  await c.f.db.batch(others.slice(2*DAILY.verify));
  const r2=await c.call('/api/v1/auth/recovery/request','POST',{email:E});assert.deepEqual(r2,r1);assert.equal(c.sent().length,n0+1,'at the recovery ceiling nothing more is sent, response unchanged');
  assert.ok(PER_ACCOUNT_DAILY>=1);
});
test('per-account daily cap stops mailbombing one address',async t=>{
  const c=await setup(t,'em-bomb');
  await c.call('/api/v1/auth/register','POST',{email:E,password:P});
  const uid=await c.f.db.prepare('SELECT id FROM users WHERE email=?').bind(E).first('id');
  await c.f.db.batch(Array.from({length:PER_ACCOUNT_DAILY},()=>c.f.db.prepare("INSERT INTO account_security_events(user_id,event,delivery,created_at) VALUES (?,'recovery_requested','provider',unixepoch())").bind(uid)));
  const n0=c.sent().length;const r=await c.call('/api/v1/auth/recovery/request','POST',{email:E});assert.equal(r.status,200);assert.equal(c.sent().length,n0);
});
test('the disabled mailer sends nothing and the flows behave as before',async t=>{
  const s=stub([200]);const f=await makeFixture(t,'em-off',{});
  assert.equal((await f.call('/api/v1/auth/register','POST',{email:E,password:P}).then(J)).status,201);
  assert.equal((await f.call('/api/v1/auth/recovery/request','POST',{email:E}).then(J)).status,200);assert.equal(s.calls.length,0);
});
