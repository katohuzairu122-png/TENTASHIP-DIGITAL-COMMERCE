// NEW-TDC-05: merchant TOTP enrolment, confirmation and removal. Every change needs an authenticated session AND the current password.
// A confirmed factor is then required by loginMerchant. Recovery codes (8, single use, shown once) are the only fallback.
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {GUARD,atomic,randomId,hashToken} from './commercial-d1.mjs';
import {limitRequests as limit,trustedOrigin as origin,passwordHash} from './identity-d1.mjs';
import {sealSeed,openSeed,base32,totpCounter,newRecoveryCodes,recoveryDigest,classifyCode,sha} from './mfa-core-d1.mjs';
const validHash=/^[a-f0-9]{32}:[a-f0-9]{64}$/;
// Full sessions live in `sessions`. Enrolment-only sessions (privileged account, no factor yet) live in their own table and are
// accepted ONLY by the MFA enrolment functions below; every other authorization path reads `sessions` and therefore refuses them.
export async function mfaSession(db,token,{allowEnrol=false}={}){
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error('authentication_required');
  const hash=await hashToken(token);
  const q=t=>'SELECT u.id id,u.password_hash password_hash FROM '+t+' s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>unixepoch() AND '+GUARD;
  let row=await db.prepare(q('sessions')).bind(hash).first();
  if(row)return {...row,hash,scope:'full'};
  if(allowEnrol){row=await db.prepare(q('merchant_mfa_enrol_sessions')).bind(hash).first();if(row)return {...row,hash,scope:'enrol'};}
  throw Error('authentication_required');
}
const liveFor=u=>' AND EXISTS(SELECT 1 FROM '+(u.scope==='enrol'?'merchant_mfa_enrol_sessions':'sessions')+' s WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>unixepoch())';
async function verified(db,token,password,ip,bucket,allowEnrol=false){
  const u=await mfaSession(db,token,{allowEnrol});
  await limit(db,bucket+'-ip:'+origin(ip),30);await limit(db,bucket+'-account:'+sha(u.id),8);
  if(typeof password!=='string'||password.length>256)throw Error('invalid_credentials');
  const valid=validHash.test(u.password_hash),stored=valid?u.password_hash:'0'.repeat(32)+':'+'0'.repeat(64);
  const computed=await passwordHash(password,stored.split(':')[0]);
  if(!valid||!timingSafeEqual(Buffer.from(computed),Buffer.from(stored)))throw Error('invalid_credentials');
  return u;
}
const factorOf=(db,id)=>db.prepare('SELECT state,hex(encrypted_seed) seed,last_counter FROM merchant_mfa_factors WHERE user_id=?').bind(id).first();
export async function mfaStart(db,key,token,password,ip){
  const u=await verified(db,token,password,ip,'mfa-start',true);
  const f=await factorOf(db,u.id);if(f?.state==='confirmed')throw Error('mfa_already_enrolled');
  const seed=randomBytes(20),sealed=sealSeed(key,u.id,seed),secret=base32(seed);seed.fill(0);
  const r=await atomic(db,[db.prepare("INSERT INTO merchant_mfa_factors SELECT ?,'pending',?,-1,unixepoch(),NULL WHERE "+GUARD+liveFor(u)+" ON CONFLICT(user_id) DO UPDATE SET encrypted_seed=excluded.encrypted_seed,created_at=excluded.created_at,last_counter=-1 WHERE merchant_mfa_factors.state='pending' RETURNING user_id").bind(u.id,sealed,u.hash,u.id)]);
  if(r[0].results.length!==1)throw Error('mfa_already_enrolled');
  const email=(await db.prepare('SELECT email FROM users WHERE id=?').bind(u.id).first('email'));
  return {seed_base32:secret,otpauth_uri:'otpauth://totp/Tentaship%20Commerce:'+encodeURIComponent(email)+'?secret='+secret+'&issuer=Tentaship%20Commerce&algorithm=SHA1&digits=6&period=30',period:30,digits:6,algorithm:'SHA1',status:'pending_confirmation'};
}
export async function mfaConfirm(db,key,token,code,ip){
  const u=await mfaSession(db,token,{allowEnrol:true});
  await limit(db,'mfa-confirm-ip:'+origin(ip),30);await limit(db,'mfa-confirm-account:'+sha(u.id),8);
  const c=classifyCode(code);if(!c||c.kind!=='totp')throw Error('invalid_credentials');
  const f=await factorOf(db,u.id);if(!f||f.state!=='pending')throw Error('mfa_not_pending');
  const seed=openSeed(key,u.id,f.seed),n=totpCounter(seed,c.code,Math.floor(Date.now()/1000),-1);seed.fill(0);
  if(n===null)throw Error('invalid_credentials');
  const codes=newRecoveryCodes(),ev=randomId();
  // Every dependent statement is gated on THIS batch's event row, which is inserted only if this batch's factor UPDATE changed a row.
  // (A "factor is confirmed" check would also be true for a concurrent loser, which would then replace the winner's recovery codes.)
  const mine=" AND EXISTS(SELECT 1 FROM merchant_mfa_events e WHERE e.id=? AND e.user_id=?)";
  // An enrolment-only session is exchanged for a full session in the same batch: proof row first (the sessions trigger requires it), then the session, then the enrolment session is consumed.
  const upgrade=u.scope==='enrol'?randomBytes(32).toString('base64url'):null,upHash=upgrade?await hashToken(upgrade):null;
  const upStmts=upgrade?[
    db.prepare("INSERT INTO merchant_mfa_login_proofs SELECT ?,?,unixepoch() WHERE 1=1"+mine).bind(upHash,u.id,ev,u.id),
    db.prepare("INSERT INTO sessions SELECT ?,?,unixepoch()+3600 WHERE EXISTS(SELECT 1 FROM merchant_mfa_login_proofs p WHERE p.token_hash=? AND p.user_id=?)"+mine+" RETURNING expires_at").bind(upHash,u.id,upHash,u.id,ev,u.id),
    db.prepare("DELETE FROM merchant_mfa_enrol_sessions WHERE token_hash=? AND user_id=? AND EXISTS(SELECT 1 FROM sessions s WHERE s.token_hash=?)").bind(u.hash,u.id,upHash)
  ]:[];
  const r=await atomic(db,[
    db.prepare("UPDATE merchant_mfa_factors SET state='confirmed',confirmed_at=unixepoch(),last_counter=? WHERE user_id=? AND state='pending' AND hex(encrypted_seed)=? AND "+GUARD+liveFor(u)+" RETURNING user_id").bind(n,u.id,f.seed,u.hash,u.id),
    db.prepare("INSERT INTO merchant_mfa_events(id,user_id,event,created_at) SELECT ?,?,'mfa_enrolled',unixepoch() WHERE changes()=1").bind(ev,u.id),
    db.prepare("DELETE FROM merchant_mfa_recovery_codes WHERE user_id=?"+mine).bind(u.id,ev,u.id),
    ...codes.map(x=>db.prepare("INSERT INTO merchant_mfa_recovery_codes SELECT ?,?,unixepoch(),NULL WHERE 1=1"+mine).bind(recoveryDigest(x),u.id,ev,u.id)),
    ...upStmts
  ]);
  if(r[0].results.length!==1)throw Error('mfa_not_pending');
  const out={status:'mfa_enrolled',recovery_codes:codes,recovery_codes_shown_once:true};
  if(upgrade){const ins=r[r.length-2];if(ins.results.length!==1)throw Error('mfa_not_pending');Object.assign(out,{access_token:upgrade,token_type:'Bearer',expires_at:ins.results[0].expires_at,scope:'full'});}
  return out;
}
export async function mfaDisable(db,key,token,password,code,ip){
  const u=await verified(db,token,password,ip,'mfa-disable');
  const f=await factorOf(db,u.id);if(!f||f.state!=='confirmed')throw Error('mfa_not_enrolled');
  const c=classifyCode(code);if(!c)throw Error('invalid_credentials');
  let fence;
  if(c.kind==='totp'){
    const seed=openSeed(key,u.id,f.seed),n=totpCounter(seed,c.code,Math.floor(Date.now()/1000),f.last_counter);seed.fill(0);
    if(n===null)throw Error('invalid_credentials');
    fence=db.prepare("UPDATE merchant_mfa_factors SET last_counter=? WHERE user_id=? AND state='confirmed' AND last_counter<? AND "+GUARD+liveFor(u)).bind(n,u.id,n,u.hash,u.id);
  }else fence=db.prepare("UPDATE merchant_mfa_recovery_codes SET used_at=unixepoch() WHERE code_hash=? AND user_id=? AND used_at IS NULL AND "+GUARD+liveFor(u)).bind(recoveryDigest(c.code),u.id,u.hash,u.id);
  const ev=randomId(),w=" AND EXISTS(SELECT 1 FROM merchant_mfa_events e WHERE e.id=? AND e.user_id=?)";
  const r=await atomic(db,[
    fence,
    db.prepare("INSERT INTO merchant_mfa_events(id,user_id,event,created_at) SELECT ?,?,'mfa_disabled',unixepoch() WHERE changes()=1").bind(ev,u.id),
    db.prepare("DELETE FROM merchant_mfa_recovery_codes WHERE user_id=?"+w).bind(u.id,ev,u.id),
    db.prepare("DELETE FROM merchant_mfa_factors WHERE user_id=?"+w+" RETURNING user_id").bind(u.id,ev,u.id),
    // Removing the factor ends every session of the account, so a privileged account must sign in again and is then held to enrolment.
    db.prepare("DELETE FROM sessions WHERE user_id=?"+w).bind(u.id,ev,u.id)
  ]);
  if(r[3].results.length!==1)throw Error('invalid_credentials');
  return {status:'mfa_disabled'};
}
// Replace the whole set of recovery codes. Needs a full session, the current password AND a live authenticator or unused recovery code
// (the same proof as turning the factor off). The proof is fenced exactly once (TOTP replay counter, or the recovery code is consumed),
// the 8 new codes are inserted, and every other code (used or not) is deleted, all in one batch gated by changes() so a lost race
// or a failed proof changes nothing. No new event type exists in 0036's CHECK, and migrations are frozen, so no event row is written.
export async function mfaRegenerate(db,key,token,password,code,ip){
  const u=await verified(db,token,password,ip,'mfa-regen');
  const f=await factorOf(db,u.id);if(!f||f.state!=='confirmed')throw Error('mfa_not_enrolled');
  const c=classifyCode(code);if(!c)throw Error('invalid_credentials');
  let fence;
  if(c.kind==='totp'){
    const seed=openSeed(key,u.id,f.seed),n=totpCounter(seed,c.code,Math.floor(Date.now()/1000),f.last_counter);seed.fill(0);
    if(n===null)throw Error('invalid_credentials');
    fence=db.prepare("UPDATE merchant_mfa_factors SET last_counter=? WHERE user_id=? AND state='confirmed' AND last_counter<? AND "+GUARD+liveFor(u)+" RETURNING user_id").bind(n,u.id,n,u.hash,u.id);
  }else fence=db.prepare("UPDATE merchant_mfa_recovery_codes SET used_at=unixepoch() WHERE code_hash=? AND user_id=? AND used_at IS NULL AND "+GUARD+liveFor(u)+" RETURNING user_id").bind(recoveryDigest(c.code),u.id,u.hash,u.id);
  const codes=newRecoveryCodes(),digests=codes.map(recoveryDigest);
  // Each statement runs only if the previous one changed exactly one row, so the chain stops at the first failure.
  const r=await atomic(db,[
    fence,
    ...digests.map(d=>db.prepare("INSERT INTO merchant_mfa_recovery_codes SELECT ?,?,unixepoch(),NULL WHERE changes()=1 RETURNING code_hash").bind(d,u.id)),
    db.prepare("DELETE FROM merchant_mfa_recovery_codes WHERE user_id=? AND code_hash NOT IN ("+digests.map(()=>'?').join(',')+") AND (SELECT COUNT(*) FROM merchant_mfa_recovery_codes n WHERE n.user_id=? AND n.code_hash IN ("+digests.map(()=>'?').join(',')+"))="+digests.length).bind(u.id,...digests,u.id,...digests)
  ]);
  if(r[0].results.length!==1||r.slice(1,1+digests.length).some(x=>x.results.length!==1))throw Error('invalid_credentials');
  return {status:'recovery_codes_regenerated',recovery_codes:codes,recovery_codes_shown_once:true,previous_codes_invalidated:true};
}
export async function mfaStatus(db,id){
  const f=await db.prepare("SELECT state FROM merchant_mfa_factors WHERE user_id=?").bind(id).first();
  const p=await db.prepare("SELECT 1 x FROM memberships WHERE user_id=? AND role IN ('owner','manager') LIMIT 1").bind(id).first();
  const left=f?.state==='confirmed'?await db.prepare('SELECT COUNT(*) n FROM merchant_mfa_recovery_codes WHERE user_id=? AND used_at IS NULL').bind(id).first('n'):0;
  return {enrolled:f?.state==='confirmed',pending:f?.state==='pending',required_for_role:!!p,recovery_codes_remaining:left};
}
