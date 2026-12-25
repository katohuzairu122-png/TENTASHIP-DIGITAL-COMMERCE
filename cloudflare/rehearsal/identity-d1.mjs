// Synthetic Node runtime only. Python-compatible password custody.
import {randomBytes,scrypt,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {GUARD,atomic,randomId,hashToken} from './commercial-d1.mjs';
import {openSeed,totpCounter,classifyCode,recoveryDigest} from './mfa-core-d1.mjs';
const derive=promisify(scrypt);
const sha=v=>createHash('sha256').update(v).digest('hex');
const validHash=/^[a-f0-9]{32}:[a-f0-9]{64}$/;
function credentials(email,password){
  if(typeof email!=='string'||email.length>254||/[\x00-\x1f\ud800-\udfff]/u.test(email)||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))throw Error('invalid_email');
  if(typeof password!=='string'||[...password].length<12||[...password].length>128||/[\ud800-\udfff]/u.test(password))throw Error('invalid_password');
  return email.trim().toLowerCase();
}
async function passwordHash(password,salt=randomBytes(16).toString('hex')){
  const result=await derive(password,Buffer.from(salt,'hex'),32,{N:16384,r:8,p:1,maxmem:32*1024*1024});
  return salt+':'+result.toString('hex');
}
async function limit(db,key,max){
  const r=await atomic(db,[
    db.prepare('DELETE FROM auth_limits WHERE window_start<unixepoch()-3600 AND '+GUARD),
    db.prepare("INSERT INTO auth_limits(bucket,window_start,attempts) SELECT ?,unixepoch(),1 WHERE "+GUARD+" ON CONFLICT(bucket) DO UPDATE SET window_start=CASE WHEN auth_limits.window_start<=unixepoch()-900 THEN unixepoch() ELSE auth_limits.window_start END, attempts=CASE WHEN auth_limits.window_start<=unixepoch()-900 THEN 1 ELSE auth_limits.attempts+1 END WHERE auth_limits.window_start<=unixepoch()-900 OR auth_limits.attempts<? RETURNING attempts").bind(sha(key),max)
  ]);
  if(r[1].results.length!==1)throw Error('rate_limited_or_unavailable');
}
function origin(ip){if(typeof ip!=='string'||!ip||ip.length>128)throw Error('invalid_origin');return ip;}
export async function registerMerchant(db,email,password,ip){
  await limit(db,'register:'+origin(ip),10);
  const e=credentials(email,password),u=randomId(),ph=await passwordHash(password);
  const [r]=await atomic(db,[db.prepare('INSERT INTO users SELECT ?,?,?,unixepoch() WHERE '+GUARD+' ON CONFLICT(email) DO NOTHING RETURNING id,email').bind(u,e,ph)]);
  if(r.results.length!==1)throw Error('account_unavailable');
  return r.results[0];
}
// `mfa` = {key,code}. A confirmed second factor is mandatory for that account: no code, no session. The replay fence (TOTP counter or
// recovery-code consumption) is the first statement of the same atomic batch that issues the session, which only proceeds if it changed a row.
export async function loginMerchant(db,email,password,ip,mfa={}){
  await limit(db,'login-ip:'+origin(ip),30);
  const e=credentials(email,password);
  await limit(db,'login-account:'+e,8);
  const user=await db.prepare('SELECT id,password_hash FROM users WHERE email=? AND '+GUARD).bind(e).first();
  const valid=!!user&&validHash.test(user.password_hash);
  const stored=valid?user.password_hash:'0'.repeat(32)+':'+'0'.repeat(64);
  const computed=await passwordHash(password,stored.split(':')[0]);
  if(!timingSafeEqual(Buffer.from(computed),Buffer.from(stored))||!valid)throw Error('invalid_credentials');
  const factor=await db.prepare("SELECT hex(encrypted_seed) seed,last_counter FROM merchant_mfa_factors WHERE user_id=? AND state='confirmed'").bind(user.id).first();
  const token=randomBytes(32).toString('base64url'),hash=await hashToken(token),event=randomId();
  if(factor){
    if(mfa.code===undefined||mfa.code===null||mfa.code==='')throw Error('mfa_required');
    const c=classifyCode(mfa.code);if(!c)throw Error('invalid_credentials');
    let fence;
    if(c.kind==='totp'){
      const seed=openSeed(mfa.key,user.id,factor.seed),n=totpCounter(seed,c.code,Math.floor(Date.now()/1000),factor.last_counter);seed.fill(0);
      if(n===null)throw Error('invalid_credentials');
      fence=db.prepare("UPDATE merchant_mfa_factors SET last_counter=? WHERE user_id=? AND state='confirmed' AND last_counter<? AND "+GUARD).bind(n,user.id,n);
    }else fence=db.prepare("UPDATE merchant_mfa_recovery_codes SET used_at=unixepoch() WHERE code_hash=? AND user_id=? AND used_at IS NULL AND "+GUARD).bind(recoveryDigest(c.code),user.id);
    // fence -> one-time proof (required by the sessions trigger) -> session -> event; every step proceeds only if the previous changed a row.
    const results=await atomic(db,[
      fence,
      db.prepare('INSERT INTO merchant_mfa_login_proofs SELECT ?,id,unixepoch() FROM users WHERE id=? AND password_hash=? AND changes()=1 AND '+GUARD).bind(hash,user.id,stored),
      db.prepare('INSERT INTO sessions SELECT ?,id,unixepoch()+3600 FROM users WHERE id=? AND password_hash=? AND changes()=1 AND '+GUARD+' RETURNING expires_at').bind(hash,user.id,stored),
      db.prepare("INSERT INTO merchant_mfa_events(id,user_id,event,created_at) SELECT ?,?,?,unixepoch() WHERE changes()=1").bind(event,user.id,c.kind==='totp'?'mfa_login':'recovery_code_login'),
      db.prepare('DELETE FROM sessions WHERE expires_at<=unixepoch() AND '+GUARD),
      db.prepare('DELETE FROM merchant_mfa_login_proofs WHERE created_at<unixepoch()-7200 AND '+GUARD)
    ]);
    if(results[2].results.length!==1)throw Error('invalid_credentials');
    return {access_token:token,token_type:'Bearer',expires_at:results[2].results[0].expires_at};
  }
  // No factor. Privileged accounts (owner/manager) get an enrolment-only session while the policy is enforced; the decision is made
  // inside the statements, so a concurrent membership or policy change cannot yield a full session. Exactly one of the two inserts applies.
  const results=await atomic(db,[
    db.prepare("INSERT INTO merchant_mfa_enrol_sessions SELECT ?,id,unixepoch()+900 FROM users WHERE id=? AND password_hash=? AND "+GUARD+" AND NOT EXISTS(SELECT 1 FROM merchant_mfa_factors f WHERE f.user_id=users.id AND f.state='confirmed') AND (SELECT enforce_privileged FROM merchant_mfa_policy WHERE id=1)=1 AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=users.id AND m.role IN ('owner','manager')) RETURNING expires_at").bind(hash,user.id,stored),
    db.prepare('INSERT INTO sessions SELECT ?,id,unixepoch()+3600 FROM users WHERE id=? AND password_hash=? AND '+GUARD+' AND NOT EXISTS(SELECT 1 FROM merchant_mfa_enrol_sessions e WHERE e.token_hash=?) RETURNING expires_at').bind(hash,user.id,stored,hash),
    db.prepare('DELETE FROM sessions WHERE expires_at<=unixepoch() AND '+GUARD),
    db.prepare('DELETE FROM merchant_mfa_enrol_sessions WHERE expires_at<=unixepoch() AND '+GUARD)
  ]);
  if(results[0].results.length===1)return {access_token:token,token_type:'Bearer',expires_at:results[0].results[0].expires_at,scope:'mfa_enrolment_only',mfa_enrolment_required:true};
  if(results[1].results.length!==1)throw Error('invalid_credentials');
  return {access_token:token,token_type:'Bearer',expires_at:results[1].results[0].expires_at};
}
// Authenticated credential maintenance (TCDC-MVP-01A). The current password is verified against the stored hash,
// and the replacement and the revocation of every session of that account commit together or not at all.
async function sessionUser(db,token){
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error('authentication_required');
  const hash=await hashToken(token);
  const row=await db.prepare('SELECT u.id id,u.password_hash password_hash FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>unixepoch() AND '+GUARD).bind(hash).first();
  if(!row)throw Error('authentication_required');
  return {...row,hash};
}
// UAT-04A: a browser reload loses the in-memory bearer. The HttpOnly cookie carries the SAME server-side session (never a new one,
// never a renewal), so resume only re-reads an unexpired, unrevoked session and cannot bypass MFA or extend its lifetime.
export async function resumeSession(db,token){
  const u=await sessionUser(db,token);
  const row=await db.prepare('SELECT expires_at FROM sessions WHERE token_hash=? AND expires_at>unixepoch() AND '+GUARD).bind(u.hash).first();
  if(!row)throw Error('authentication_required');
  return {access_token:token,token_type:'Bearer',expires_at:row.expires_at};
}
export async function changePassword(db,token,current,next,ip){
  const u=await sessionUser(db,token);
  await limit(db,'pwchange-ip:'+origin(ip),30);await limit(db,'pwchange-account:'+sha(u.id),8);
  if(typeof current!=='string'||current.length>256)throw Error('invalid_credentials');
  credentials('x@x.xx',next);
  if(current===next)throw Error('invalid_password');
  const stored=u.password_hash,valid=validHash.test(stored);
  const computed=await passwordHash(current,(valid?stored:'0'.repeat(32)+':'+'0'.repeat(64)).split(':')[0]);
  if(!valid||!timingSafeEqual(Buffer.from(computed),Buffer.from(stored)))throw Error('invalid_credentials');
  const fresh=await passwordHash(next);
  const r=await atomic(db,[
    db.prepare('UPDATE users SET password_hash=? WHERE id=? AND password_hash=? AND EXISTS(SELECT 1 FROM sessions s WHERE s.token_hash=? AND s.user_id=users.id AND s.expires_at>unixepoch()) AND '+GUARD+' RETURNING id').bind(fresh,u.id,stored,u.hash),
    db.prepare('DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users x WHERE x.id=? AND x.password_hash=?)').bind(u.id,u.id,fresh)
  ]);
  if(r[0].results.length!==1)throw Error('invalid_credentials');
  return {status:'password_changed',sessions_revoked:true};
}
export async function revokeAllSessions(db,token){
  const u=await sessionUser(db,token);
  const r=await atomic(db,[db.prepare('DELETE FROM sessions WHERE user_id=? AND '+GUARD+' RETURNING token_hash').bind(u.id)]);
  return {status:'all_sessions_revoked',revoked:r[0].results.length};
}
export async function createLegacyBusiness(db,token,name){
  if(typeof name!=='string'||![...name.trim()].length||[...name.trim()].length>120||/[\x00-\x1f\ud800-\udfff]/u.test(name))throw Error('invalid_name');
  const hash=await hashToken(token),b=randomId(),audit=randomId();
  const results=await atomic(db,[
    db.prepare('INSERT INTO businesses SELECT ?,?,unixepoch() WHERE EXISTS(SELECT 1 FROM sessions s WHERE s.token_hash=? AND s.expires_at>unixepoch() AND NOT EXISTS(SELECT 1 FROM pcom_accounts p WHERE p.user_id=s.user_id)) AND '+GUARD).bind(b,name.trim(),hash),
    db.prepare("INSERT INTO memberships SELECT b.id,s.user_id,'owner',NULL FROM businesses b JOIN sessions s ON s.token_hash=? WHERE b.id=?").bind(hash,b),
    db.prepare("INSERT INTO identity_audit SELECT ?,business_id,user_id,'business.create',business_id,unixepoch() FROM memberships WHERE business_id=? AND role='owner'").bind(audit,b),
    db.prepare('SELECT b.id,b.name,m.role FROM businesses b JOIN memberships m ON m.business_id=b.id WHERE b.id=?').bind(b)
  ]);
  if(results[3].results.length!==1)throw Error('authentication_or_onboarding_required');
  return results[3].results[0];
}


// UAT-04 session policy (migration 0044). sessions.expires_at is the INACTIVITY deadline (one hour); session_lifetimes bounds the whole
// session to eight hours and records the last password confirmation. Sliding is capped at the absolute limit and writes at most once per
// five minutes of activity, so the effective inactivity window is 55-60 minutes. Sessions that predate 0044 have no lifetime row, are
// never extended and simply expire. Nothing here can mint a session or bypass the MFA proof trigger.
export const SESSION_IDLE_SECONDS=3600,SESSION_ABSOLUTE_SECONDS=28800,REAUTH_WINDOW_SECONDS=600;
export async function touchSession(db,token){
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return false;
  const hash=await hashToken(token);
  const r=await db.prepare('UPDATE sessions SET expires_at=MIN(unixepoch()+3600,(SELECT l.absolute_expires_at FROM session_lifetimes l WHERE l.token_hash=sessions.token_hash)) WHERE token_hash=? AND expires_at>unixepoch() AND expires_at<unixepoch()+3300 AND EXISTS(SELECT 1 FROM session_lifetimes l WHERE l.token_hash=sessions.token_hash AND l.absolute_expires_at>unixepoch()) AND '+GUARD+' RETURNING 1 AS n').bind(hash).all();
  return (r.results||[]).length===1;
}
export async function sessionStatus(db,token){
  const u=await sessionUser(db,token);
  const row=await db.prepare('SELECT s.expires_at idle_expires_at,l.absolute_expires_at absolute_expires_at,l.reauthenticated_at reauthenticated_at,unixepoch() now FROM sessions s LEFT JOIN session_lifetimes l ON l.token_hash=s.token_hash WHERE s.token_hash=? AND s.expires_at>unixepoch() AND '+GUARD).bind(u.hash).first();
  if(!row)throw Error('authentication_required');
  return {idle_expires_at:row.idle_expires_at,absolute_expires_at:row.absolute_expires_at??row.idle_expires_at,server_time:row.now,recently_confirmed:row.reauthenticated_at!=null&&row.reauthenticated_at>row.now-REAUTH_WINDOW_SECONDS,idle_timeout_seconds:SESSION_IDLE_SECONDS,maximum_session_seconds:SESSION_ABSOLUTE_SECONDS};
}
// Confirms the signed-in person again with the account password (rate limited, same hash comparison as sign-in) and stamps THIS session only.
export async function reauthenticate(db,token,password,ip){
  const u=await sessionUser(db,token);
  await limit(db,'reauth-ip:'+origin(ip),30);await limit(db,'reauth-account:'+sha(u.id),8);
  if(typeof password!=='string'||password.length>256)throw Error('invalid_credentials');
  const stored=u.password_hash,valid=validHash.test(stored);
  const computed=await passwordHash(password,(valid?stored:'0'.repeat(32)+':'+'0'.repeat(64)).split(':')[0]);
  if(!valid||!timingSafeEqual(Buffer.from(computed),Buffer.from(stored)))throw Error('invalid_credentials');
  const r=await atomic(db,[db.prepare('UPDATE session_lifetimes SET reauthenticated_at=unixepoch() WHERE token_hash=? AND EXISTS(SELECT 1 FROM sessions s JOIN users x ON x.id=s.user_id WHERE s.token_hash=session_lifetimes.token_hash AND s.expires_at>unixepoch() AND x.password_hash=?) RETURNING 1 AS n').bind(u.hash,stored)]);
  if(r[0].results.length!==1)throw Error('reauthentication_unavailable');
  return {status:'confirmed',valid_for_seconds:REAUTH_WINDOW_SECONDS};
}
export async function requireRecentAuth(db,token){
  const u=await sessionUser(db,token);
  const row=await db.prepare('SELECT 1 AS n FROM session_lifetimes WHERE token_hash=? AND reauthenticated_at>unixepoch()-600').bind(u.hash).first();
  if(!row)throw Error('reauthentication_required');
}
export {limit as limitRequests,origin as trustedOrigin,sessionUser};

export {credentials,passwordHash};
