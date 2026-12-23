// NEW-TDC-05: merchant TOTP enrolment, confirmation and removal. Every change needs an authenticated session AND the current password.
// A confirmed factor is then required by loginMerchant. Recovery codes (8, single use, shown once) are the only fallback.
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {GUARD,atomic,randomId} from './commercial-d1.mjs';
import {limitRequests as limit,trustedOrigin as origin,sessionUser,passwordHash} from './identity-d1.mjs';
import {sealSeed,openSeed,base32,totpCounter,newRecoveryCodes,recoveryDigest,classifyCode,sha} from './mfa-core-d1.mjs';
const validHash=/^[a-f0-9]{32}:[a-f0-9]{64}$/;
async function verified(db,token,password,ip,bucket){
  const u=await sessionUser(db,token);
  await limit(db,bucket+'-ip:'+origin(ip),30);await limit(db,bucket+'-account:'+sha(u.id),8);
  if(typeof password!=='string'||password.length>256)throw Error('invalid_credentials');
  const valid=validHash.test(u.password_hash),stored=valid?u.password_hash:'0'.repeat(32)+':'+'0'.repeat(64);
  const computed=await passwordHash(password,stored.split(':')[0]);
  if(!valid||!timingSafeEqual(Buffer.from(computed),Buffer.from(stored)))throw Error('invalid_credentials');
  return u;
}
const live=' AND EXISTS(SELECT 1 FROM sessions s WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>unixepoch())';
const factorOf=(db,id)=>db.prepare('SELECT state,hex(encrypted_seed) seed,last_counter FROM merchant_mfa_factors WHERE user_id=?').bind(id).first();
export async function mfaStart(db,key,token,password,ip){
  const u=await verified(db,token,password,ip,'mfa-start');
  const f=await factorOf(db,u.id);if(f?.state==='confirmed')throw Error('mfa_already_enrolled');
  const seed=randomBytes(20),sealed=sealSeed(key,u.id,seed),secret=base32(seed);seed.fill(0);
  const r=await atomic(db,[db.prepare("INSERT INTO merchant_mfa_factors SELECT ?,'pending',?,-1,unixepoch(),NULL WHERE "+GUARD+live+" ON CONFLICT(user_id) DO UPDATE SET encrypted_seed=excluded.encrypted_seed,created_at=excluded.created_at,last_counter=-1 WHERE merchant_mfa_factors.state='pending' RETURNING user_id").bind(u.id,sealed,u.hash,u.id)]);
  if(r[0].results.length!==1)throw Error('mfa_already_enrolled');
  const email=(await db.prepare('SELECT email FROM users WHERE id=?').bind(u.id).first('email'));
  return {seed_base32:secret,otpauth_uri:'otpauth://totp/Tentaship%20Commerce:'+encodeURIComponent(email)+'?secret='+secret+'&issuer=Tentaship%20Commerce&algorithm=SHA1&digits=6&period=30',period:30,digits:6,algorithm:'SHA1',status:'pending_confirmation'};
}
export async function mfaConfirm(db,key,token,code,ip){
  const u=await sessionUser(db,token);
  await limit(db,'mfa-confirm-ip:'+origin(ip),30);await limit(db,'mfa-confirm-account:'+sha(u.id),8);
  const c=classifyCode(code);if(!c||c.kind!=='totp')throw Error('invalid_credentials');
  const f=await factorOf(db,u.id);if(!f||f.state!=='pending')throw Error('mfa_not_pending');
  const seed=openSeed(key,u.id,f.seed),n=totpCounter(seed,c.code,Math.floor(Date.now()/1000),-1);seed.fill(0);
  if(n===null)throw Error('invalid_credentials');
  const codes=newRecoveryCodes(),ev=randomId();
  const witness=" AND EXISTS(SELECT 1 FROM merchant_mfa_factors f WHERE f.user_id=? AND f.state='confirmed' AND f.last_counter=?)";
  const r=await atomic(db,[
    db.prepare("UPDATE merchant_mfa_factors SET state='confirmed',confirmed_at=unixepoch(),last_counter=? WHERE user_id=? AND state='pending' AND hex(encrypted_seed)=? AND "+GUARD+live+" RETURNING user_id").bind(n,u.id,f.seed,u.hash,u.id),
    db.prepare("DELETE FROM merchant_mfa_recovery_codes WHERE user_id=?"+witness).bind(u.id,u.id,n),
    ...codes.map(x=>db.prepare("INSERT INTO merchant_mfa_recovery_codes SELECT ?,?,unixepoch(),NULL WHERE 1=1"+witness).bind(recoveryDigest(x),u.id,u.id,n)),
    db.prepare("INSERT INTO merchant_mfa_events(id,user_id,event,created_at) SELECT ?,?,'mfa_enrolled',unixepoch() WHERE 1=1"+witness).bind(ev,u.id,u.id,n)
  ]);
  if(r[0].results.length!==1)throw Error('mfa_not_pending');
  return {status:'mfa_enrolled',recovery_codes:codes,recovery_codes_shown_once:true};
}
export async function mfaDisable(db,key,token,password,code,ip){
  const u=await verified(db,token,password,ip,'mfa-disable');
  const f=await factorOf(db,u.id);if(!f||f.state!=='confirmed')throw Error('mfa_not_enrolled');
  const c=classifyCode(code);if(!c)throw Error('invalid_credentials');
  let fence;
  if(c.kind==='totp'){
    const seed=openSeed(key,u.id,f.seed),n=totpCounter(seed,c.code,Math.floor(Date.now()/1000),f.last_counter);seed.fill(0);
    if(n===null)throw Error('invalid_credentials');
    fence=db.prepare("UPDATE merchant_mfa_factors SET last_counter=? WHERE user_id=? AND state='confirmed' AND last_counter<? AND "+GUARD+live).bind(n,u.id,n,u.hash,u.id);
  }else fence=db.prepare("UPDATE merchant_mfa_recovery_codes SET used_at=unixepoch() WHERE code_hash=? AND user_id=? AND used_at IS NULL AND "+GUARD+live).bind(recoveryDigest(c.code),u.id,u.hash,u.id);
  const ev=randomId(),w=" AND EXISTS(SELECT 1 FROM merchant_mfa_events e WHERE e.id=? AND e.user_id=?)";
  const r=await atomic(db,[
    fence,
    db.prepare("INSERT INTO merchant_mfa_events(id,user_id,event,created_at) SELECT ?,?,'mfa_disabled',unixepoch() WHERE changes()=1").bind(ev,u.id),
    db.prepare("DELETE FROM merchant_mfa_recovery_codes WHERE user_id=?"+w).bind(u.id,ev,u.id),
    db.prepare("DELETE FROM merchant_mfa_factors WHERE user_id=?"+w+" RETURNING user_id").bind(u.id,ev,u.id)
  ]);
  if(r[3].results.length!==1)throw Error('invalid_credentials');
  return {status:'mfa_disabled'};
}
export async function mfaStatus(db,id){
  const f=await db.prepare("SELECT state FROM merchant_mfa_factors WHERE user_id=?").bind(id).first();
  const p=await db.prepare("SELECT 1 x FROM memberships WHERE user_id=? AND role IN ('owner','manager') LIMIT 1").bind(id).first();
  const left=f?.state==='confirmed'?await db.prepare('SELECT COUNT(*) n FROM merchant_mfa_recovery_codes WHERE user_id=? AND used_at IS NULL').bind(id).first('n'):0;
  return {enrolled:f?.state==='confirmed',pending:f?.state==='pending',required_for_role:!!p,recovery_codes_remaining:left};
}
