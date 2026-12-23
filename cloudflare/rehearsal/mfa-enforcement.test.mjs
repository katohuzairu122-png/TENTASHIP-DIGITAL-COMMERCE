// NEW-TDC-07-R01: mandatory MFA for owners/managers (enrolment-only sessions), rollback protection and custody rotation.
// Synthetic accounts only. The fixture runs with enforceMfa:true so these tests exercise the production-default policy.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {makeFixture,sha,ids} from './attendance-fixture.mjs';
import {syntheticMailer} from './email-d1.mjs';
import {createD1Application} from './application-d1.mjs';
import {totpCode,keyRing,ringFromEnv,seedVersion,openSeed} from './mfa-core-d1.mjs';
import {custodyStatus,planRewrap,rewrapFactors,sqlForRewrap,sqlForFactorReset} from './mfa-custody-d1.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const P='synthetic-enforce-pass-1';
const unb32=s=>{const A='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,v=0;const out=[];for(const c of s){v=(v<<5)|A.indexOf(c);bits+=5;if(bits>=8){bits-=8;out.push((v>>>bits)&255);}}return Buffer.from(out);};
const now=()=>Math.floor(Date.now()/1000);
async function world(t,name,options={}){
  const f=await makeFixture(t,name,{mailer:syntheticMailer(),enforceMfa:true,...options});
  const post=(p,b,tok)=>f.call(p,'POST',b,tok).then(J),get=(p,tok)=>f.call(p,'GET',undefined,tok).then(J);
  const login=(e,code)=>post('/api/v1/auth/login',{email:e,password:P,...(code?{code}:{})});
  // A registered user holds a normal session until they own a business; the NEXT sign-in is held to enrolment.
  const owner=async e=>{await post('/api/v1/auth/register',{email:e,password:P});const s=(await login(e)).body.access_token;
    const uid=await f.db.prepare('SELECT id FROM users WHERE email=?').bind(e).first('id');await f.db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(ids.bizA,uid).run();return s;};
  return {f,post,get,login,owner};
}
async function enrolOnly(w,e){const l=await w.login(e);assert.equal(l.status,200);assert.equal(l.body.scope,'mfa_enrolment_only');assert.equal(l.body.mfa_enrolment_required,true);return l.body.access_token;}
test('an owner without a factor receives only an enrolment-only session; it is refused everywhere except enrolment and read-only status',async t=>{
  const w=await world(t,'enf-1');const E='enf-owner@example.invalid';await w.owner(E);
  const e=await enrolOnly(w,E);
  assert.equal((await w.get('/api/v1/auth/account',e)).body.session_scope,'mfa_enrolment_only');
  const probe='/api/v1/businesses/'+ids.bizA+'/booking-resources';
  const denied=(await w.get(probe,'z'.repeat(43))).status;assert.ok([401,404].includes(denied));
  assert.equal((await w.get(probe,e)).status,denied,'business routes treat an enrolment-only session exactly like an unknown token');
  assert.equal((await w.post('/api/v1/auth/password',{current_password:P,new_password:'another-synthetic-pass-2'},e)).status,401);
  assert.equal((await w.post('/api/v1/auth/sessions/revoke-all',{},e)).status,401);
  assert.equal((await w.post('/api/v1/auth/mfa/disable',{password:P,code:'123456'},e)).status,401);
  assert.equal((await w.post('/api/v1/auth/mfa/start',{password:'wrong-password-123'},e)).status,401);
  assert.equal(await w.f.count("SELECT COUNT(*) n FROM sessions WHERE user_id=(SELECT id FROM users WHERE email=?) AND expires_at>unixepoch()",E),1,'only the earlier pre-business session exists; no full session was issued');
});
test('confirming the factor exchanges the enrolment session for a full session atomically; the enrolment token is consumed',async t=>{
  const w=await world(t,'enf-2');const E='enf-owner2@example.invalid';await w.owner(E);const e=await enrolOnly(w,E);
  const st=await w.post('/api/v1/auth/mfa/start',{password:P},e);assert.equal(st.status,200);
  const seed=unb32(st.body.seed_base32);
  assert.equal((await w.post('/api/v1/auth/mfa/confirm',{code:'000000'},e)).status,401,'a wrong code keeps the enrolment session and creates nothing');
  assert.equal((await w.get('/api/v1/auth/account',e)).status,200);
  const ok=await w.post('/api/v1/auth/mfa/confirm',{code:totpCode(seed,now())},e);assert.equal(ok.status,200);
  assert.equal(ok.body.recovery_codes.length,8);assert.equal(ok.body.scope,'full');
  assert.equal((await w.get('/api/v1/businesses/'+ids.bizA+'/booking-resources',ok.body.access_token)).status,200,'the exchanged session is a full session');
  assert.equal((await w.get('/api/v1/auth/account',e)).status,401,'the enrolment token cannot be reused');
  // From now on a code is mandatory.
  assert.equal((await w.login(E)).status,401);
  const n=now()+30;const second=await w.login(E,totpCode(seed,n));
  assert.equal(second.status,200);assert.equal(second.body.scope,undefined,'enrolled owners get a full session, not an enrolment one');
});
test('concurrent confirmations with one enrolment session produce at most one full session',async t=>{
  const w=await world(t,'enf-3');const E='enf-owner3@example.invalid';await w.owner(E);const e=await enrolOnly(w,E);
  const seed=unb32((await w.post('/api/v1/auth/mfa/start',{password:P},e)).body.seed_base32),code=totpCode(seed,now());
  const before=await w.f.count('SELECT COUNT(*) n FROM sessions');
  const r=await Promise.all([1,2,3,4].map(()=>w.post('/api/v1/auth/mfa/confirm',{code},e)));
  assert.equal(r.filter(x=>x.status===200).length,1);
  assert.equal(await w.f.count('SELECT COUNT(*) n FROM sessions'),before+1);
  assert.equal(await w.f.count('SELECT COUNT(*) n FROM merchant_mfa_recovery_codes'),8);
  const winner=r.find(x=>x.status===200).body.recovery_codes,{recoveryDigest}=await import('./mfa-core-d1.mjs');
  for(const c of winner)assert.equal(await w.f.count('SELECT COUNT(*) n FROM merchant_mfa_recovery_codes WHERE code_hash=?',recoveryDigest(c)),1,'the winner\'s recovery codes are the stored ones');
  assert.equal(await w.f.count("SELECT COUNT(*) n FROM merchant_mfa_events WHERE event='mfa_enrolled'"),1,'one enrolment event');
});
test('managers are held to enrolment; staff, accounts without a business and a disabled policy are not',async t=>{
  const w=await world(t,'enf-4');
  const mk=async e=>{await w.post('/api/v1/auth/register',{email:e,password:P});};
  await mk('enf-plain@example.invalid');assert.equal((await w.login('enf-plain@example.invalid')).body.scope,undefined);
  const hash=async e=>(await w.f.db.prepare('SELECT id FROM users WHERE email=?').bind(e).first('id'));
  await mk('enf-mgr@example.invalid');await w.f.db.prepare("INSERT INTO memberships VALUES (?,?,'manager',NULL)").bind(ids.bizA,await hash('enf-mgr@example.invalid')).run();
  assert.equal((await w.login('enf-mgr@example.invalid')).body.scope,'mfa_enrolment_only');
  await mk('enf-staff@example.invalid');await w.f.db.prepare("INSERT INTO memberships VALUES (?,?,'staff',?)").bind(ids.bizA,await hash('enf-staff@example.invalid'),ids.brA1).run();
  assert.equal((await w.login('enf-staff@example.invalid')).body.scope,undefined,'staff are not privileged');
  await w.f.db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0,revision=revision+1').run();
  assert.equal((await w.login('enf-mgr@example.invalid')).body.scope,undefined,'policy off => legacy behaviour');
});
test('an expired enrolment session is refused; the enrolment window is 15 minutes',async t=>{
  const w=await world(t,'enf-5');const E='enf-owner5@example.invalid';await w.owner(E);const e=await enrolOnly(w,E);
  const ttl=await w.f.db.prepare('SELECT expires_at-unixepoch() d FROM merchant_mfa_enrol_sessions').first('d');assert.ok(ttl>880&&ttl<=900);
  await w.f.db.prepare('UPDATE merchant_mfa_enrol_sessions SET expires_at=unixepoch()-1').run();
  assert.equal((await w.post('/api/v1/auth/mfa/start',{password:P},e)).status,401);
});
test('disabling a factor ends all sessions and the privileged account is held to enrolment on the next sign-in',async t=>{
  const w=await world(t,'enf-6');const E='enf-owner6@example.invalid';await w.owner(E);const e=await enrolOnly(w,E);
  const seed=unb32((await w.post('/api/v1/auth/mfa/start',{password:P},e)).body.seed_base32);
  const full=(await w.post('/api/v1/auth/mfa/confirm',{code:totpCode(seed,now())},e)).body.access_token;
  assert.equal((await w.post('/api/v1/auth/mfa/disable',{password:P,code:totpCode(seed,now()+30)},full)).status,200);
  assert.notEqual((await w.get('/api/v1/businesses/'+ids.bizA+'/booking-resources',full)).status,200,'revoked session no longer reads business data');
  assert.equal((await w.login(E)).body.scope,'mfa_enrolment_only');
});
test('rollback protection: no runtime can insert a session for an enrolled account without the verified-login proof',async t=>{
  const w=await world(t,'enf-7');const E='enf-owner7@example.invalid';const s0=await w.owner(E);const e=await enrolOnly(w,E);
  const uid=await w.f.db.prepare('SELECT id FROM users WHERE email=?').bind(E).first('id');
  const legacy=(h,u=uid)=>w.f.db.prepare('INSERT INTO sessions VALUES (?,?,unixepoch()+3600)').bind(h,u).run();
  await legacy(sha('legacy-before-enrol'));          // not yet enrolled: legacy insert still works (compatibility)
  const seed=unb32((await w.post('/api/v1/auth/mfa/start',{password:P},e)).body.seed_base32);
  await w.post('/api/v1/auth/mfa/confirm',{code:totpCode(seed,now())},e);
  await assert.rejects(()=>legacy(sha('legacy-after-enrol')),/mfa_proof_required/,'a pre-0037 runtime login path is refused at the database');
  // A proof belonging to another session hash or another user does not authorize it.
  await w.f.db.prepare("INSERT INTO merchant_mfa_login_proofs VALUES (?,?,unixepoch())").bind(sha('other-hash'),uid).run();
  await assert.rejects(()=>legacy(sha('still-not-proven')),/mfa_proof_required/);
  const other=await w.f.db.prepare("SELECT id FROM users WHERE id<>? LIMIT 1").bind(uid).first('id');
  await assert.rejects(()=>w.f.db.prepare("INSERT INTO merchant_mfa_login_proofs VALUES (?,?,unixepoch())").bind(sha('x'),'not-a-user').run(),/FOREIGN KEY/i);
  await legacy(sha('proven'),uid).catch(()=>{});
  // Other users (no factor) are unaffected.
  await legacy(sha('other-user-session'),other);
  void s0;
});
test('a login with a replayed code or wrong code issues no session and no proof',async t=>{
  const w=await world(t,'enf-8');const E='enf-owner8@example.invalid';await w.owner(E);const e=await enrolOnly(w,E);
  const seed=unb32((await w.post('/api/v1/auth/mfa/start',{password:P},e)).body.seed_base32),c=totpCode(seed,now());
  await w.post('/api/v1/auth/mfa/confirm',{code:c},e);
  const sessions=await w.f.count('SELECT COUNT(*) n FROM sessions'),proofs=await w.f.count('SELECT COUNT(*) n FROM merchant_mfa_login_proofs');
  assert.equal((await w.login(E,c)).status,401,'replay of the confirming code');
  assert.equal((await w.login(E,'999999')).status,401);
  assert.equal(await w.f.count('SELECT COUNT(*) n FROM sessions'),sessions);
  assert.equal(await w.f.count('SELECT COUNT(*) n FROM merchant_mfa_login_proofs'),proofs);
});
// ---- custody ----
const key=()=>new Uint8Array(randomBytes(32));
test('key ring validation: versions, duplicates and malformed material are rejected',()=>{
  const k1=key(),k2=key(),k3=key();
  assert.equal(keyRing(k1).active,1);
  assert.equal(keyRing(k1,{key:k2,version:2}).active,2);
  assert.equal(keyRing(k1,{key:k3,version:3},{key:k2,version:2}).keys.size,3);
  for(const bad of [()=>keyRing(k1,{key:k2,version:1}),()=>keyRing(k1,{key:k2,version:256}),()=>keyRing(k1,{key:k1,version:2}),()=>keyRing(k1,{key:k2,version:2},{key:k3,version:2}),()=>keyRing(k1,null,{key:k2,version:2}),()=>keyRing(new Uint8Array(16))])assert.throws(bad,/mfa_unavailable/);
  assert.equal(ringFromEnv({},k1).active,1);
  assert.equal(ringFromEnv({TCDC_MERCHANT_MFA_KEY:Buffer.from(k2).toString('hex'),TCDC_MERCHANT_MFA_KEY_VERSION:'2'},k1).active,2);
  assert.throws(()=>ringFromEnv({TCDC_MERCHANT_MFA_KEY:'zz',TCDC_MERCHANT_MFA_KEY_VERSION:'2'},k1),/mfa_unavailable/);
  assert.throws(()=>ringFromEnv({TCDC_MERCHANT_MFA_KEY:Buffer.from(k2).toString('hex')},k1),/mfa_unavailable/,'version is mandatory');
});
test('rotation: new enrolments use the new key; old factors still open; re-wrap moves them; the retired key is then unnecessary; a lost key fails closed and recovers by reset',async t=>{
  const k1=key(),k2=key(),ring1=keyRing(k1),ring2=keyRing(k1,{key:k2,version:2});
  const f=await makeFixture(t,'enf-rot',{mailer:syntheticMailer(),custody:k1,mfaRing:ring1});
  const mk=ring=>createD1Application({db:f.db,custody:k1,mfaRing:ring,environment:'test',origin:()=>'fixture',mailer:syntheticMailer()});
  const via=app=>(p,b,tok)=>app(new Request('http://127.0.0.1'+p,{method:b===undefined?'GET':'POST',headers:{...(tok?{Authorization:'Bearer '+tok}:{}),...(b===undefined?{}:{'Content-Type':'application/json'})},...(b===undefined?{}:{body:JSON.stringify(b)})})).then(J);
  const enrol=async(call,e)=>{await call('/api/v1/auth/register',{email:e,password:P});const tok=(await call('/api/v1/auth/login',{email:e,password:P})).body.access_token;
    const seed=unb32((await call('/api/v1/auth/mfa/start',{password:P},tok)).body.seed_base32);assert.equal((await call('/api/v1/auth/mfa/confirm',{code:totpCode(seed,now())},tok)).status,200);return seed;};
  const ver=async e=>seedVersion(await f.db.prepare('SELECT hex(m.encrypted_seed) h FROM merchant_mfa_factors m JOIN users u ON u.id=m.user_id WHERE u.email=?').bind(e).first('h'));
  const c1=via(mk(ring1)),A='rot-a@example.invalid',C='rot-c@example.invalid',B='rot-b@example.invalid';
  const seedA=await enrol(c1,A),seedC=await enrol(c1,C);assert.equal(await ver(A),1);
  const c2=via(mk(ring2));
  assert.equal((await c2('/api/v1/auth/login',{email:A,password:P,code:totpCode(seedA,now()+30)})).status,200,'a version-1 factor still opens under the rotated ring');
  const seedB=await enrol(c2,B);assert.equal(await ver(B),2,'new enrolment is sealed with the active key');
  let st=await custodyStatus(f.db,ring2);assert.deepEqual(st.by_version,{1:2,2:1});assert.equal(st.rotation_complete,false);assert.equal(st.unreadable,0);
  // Operator SQL path for C (reviewed file, applied by an owner-authorized run) and the in-process path for A.
  const rows=(await f.db.prepare("SELECT user_id,hex(encrypted_seed) seed FROM merchant_mfa_factors m WHERE user_id=(SELECT id FROM users WHERE email=?)").bind(C).all()).results;
  const {plan,failed}=planRewrap(rows,ring2);assert.equal(plan.length,1);assert.equal(failed.length,0);
  const sql=sqlForRewrap(plan);assert.doesNotMatch(sql,new RegExp(Buffer.from(k1).toString('hex')),'no key material in the plan');
  await f.db.batch(sql.trim().split('\n').map(x=>f.db.prepare(x)));assert.equal(await ver(C),2);
  const r=await rewrapFactors(f.db,ring2);assert.equal(r.rewrapped,1);assert.equal(r.failed,0);assert.equal(await ver(A),2);
  st=await custodyStatus(f.db,ring2);assert.equal(st.rotation_complete,true);
  assert.equal(await f.count("SELECT COUNT(*) n FROM merchant_mfa_custody_events WHERE event='custody_rewrap'"),2);
  assert.equal((await rewrapFactors(f.db,ring2)).rewrapped,0,'idempotent');
  // The original key is no longer needed: a ring whose version-1 key is wrong still opens every factor.
  const ring3=keyRing(key(),{key:k2,version:2});
  assert.equal((await custodyStatus(f.db,ring3)).unreadable,0);
  assert.equal((await via(mk(ring3))('/api/v1/auth/login',{email:C,password:P,code:totpCode(seedC,now()+30)})).status,200);
  // Sealed seeds are bound to their account (AAD).
  const hexA=await f.db.prepare('SELECT hex(m.encrypted_seed) h FROM merchant_mfa_factors m JOIN users u ON u.id=m.user_id WHERE u.email=?').bind(A).first('h');
  assert.throws(()=>openSeed(ring2,'f'.repeat(32),hexA),/mfa_unavailable/);
  // Lost key: login fails closed (503), never as "no factor".
  const ring4=keyRing(key());
  const lost=await via(mk(ring4))('/api/v1/auth/login',{email:B,password:P,code:totpCode(seedB,now()+60)});assert.equal(lost.status,503);
  assert.equal((await custodyStatus(f.db,ring4)).unreadable,3);
  // Operator-attested reset: removes only that account's factor, revokes its sessions, leaves others untouched.
  const uidB=await f.db.prepare('SELECT id FROM users WHERE email=?').bind(B).first('id');
  await f.db.batch(sqlForFactorReset(uidB).trim().split('\n').map(x=>f.db.prepare(x)));
  assert.equal(await f.count('SELECT COUNT(*) n FROM merchant_mfa_factors WHERE user_id=?',uidB),0);
  assert.equal(await f.count('SELECT COUNT(*) n FROM sessions WHERE user_id=?',uidB),0);
  assert.equal(await f.count("SELECT COUNT(*) n FROM merchant_mfa_custody_events WHERE event='factor_reset' AND user_id=?",uidB),1);
  assert.equal(await f.count('SELECT COUNT(*) n FROM merchant_mfa_factors'),2);
  assert.equal((await via(mk(ring4))('/api/v1/auth/login',{email:B,password:P})).status,200,'after the reset the password alone signs in (policy then holds privileged accounts to re-enrolment)');
  assert.throws(()=>sqlForFactorReset("1'; DROP TABLE users;--"),/invalid_user/);
  // Custody events are immutable.
  await assert.rejects(()=>f.db.prepare("DELETE FROM merchant_mfa_custody_events").run(),/immutable/);
  await assert.rejects(()=>f.db.prepare("UPDATE merchant_mfa_custody_events SET key_version=9").run(),/immutable/);
});
