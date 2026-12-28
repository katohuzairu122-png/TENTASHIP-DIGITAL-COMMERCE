// NEW-TDC-04: email verification and password recovery. Secrets are 256-bit random values, stored only as SHA-256,
// single-use, time-limited and consumed in the same atomic batch that applies their effect.
import {randomBytes,createHash} from 'node:crypto';
import {GUARD,atomic,hashToken} from './commercial-d1.mjs';
import {mfaStatus} from './merchant-mfa-d1.mjs';
import {credentials,passwordHash,limitRequests as limit,trustedOrigin as origin} from './identity-d1.mjs';
import {emailAllowed,noticeAllowed} from './email-budget-d1.mjs';
import {outcomeOf,recordOutcome,latestDelivery} from './email-outcomes-d1.mjs';
import {timingSafeEqual} from 'node:crypto';
const sha=v=>createHash('sha256').update(v).digest('hex');
const SECRET=/^[A-Za-z0-9_-]{43}$/;
const TTL={verify_email:86400,reset_password:1800};
const live=purpose=>"token_hash=? AND purpose='"+purpose+"' AND consumed_at IS NULL AND expires_at>unixepoch() AND "+GUARD;
function newSecret(){const raw=randomBytes(32).toString('base64url');return {raw,digest:sha(raw)};}
async function session(db,token,allowEnrol=false){
  if(typeof token!=='string'||!SECRET.test(token))throw Error('authentication_required');
  const hash=await hashToken(token);
  const q=t=>'SELECT u.id id,u.email email FROM '+t+' s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>unixepoch() AND '+GUARD;
  let row=await db.prepare(q('sessions')).bind(hash).first(),scope='full';
  // Read-only account status is also available to an enrolment-only session so the client can show the enrolment step.
  if(!row&&allowEnrol){row=await db.prepare(q('merchant_mfa_enrol_sessions')).bind(hash).first();scope='enrol';}
  if(!row)throw Error('authentication_required');
  return {...row,hash,scope};
}
// rec = {db,userId}: the closed outcome code is recorded (migration 0049) without any address, token or provider text.
async function deliver(mailer,message,rec=null){
  let result;
  try{result=await mailer.send(message);}catch{/* delivery failure must never alter the response or reveal account state */result={delivered:false,reason:'send_failed'};}
  if(rec)await recordOutcome(rec.db,rec.userId,message.purpose,outcomeOf(mailer,result));
  return result;
}
// Registration and verification sends are withheld (not attempted) when a budget or per-account cap refuses them; that is recorded too.
const withheld=(db,userId,purpose)=>recordOutcome(db,userId,purpose,'withheld_limit');
export const verificationRequired=m=>m?.mode==='provider'||m?.requireVerification===true;
// TCDC-EMAIL-01. Everything below only runs for the real provider; the disabled and synthetic mailers are untouched.
// Registration (any path) sends one verification email, best effort: a delivery, budget or limiter problem never fails or changes the registration response.
export async function sendRegistrationVerification(db,userId,ip,mailer,defer=null){
  if(mailer?.mode!=='provider')return;
  try{
    const u=await db.prepare('SELECT id,email FROM users WHERE id=? AND '+GUARD).bind(userId).first();
    if(!u||await db.prepare('SELECT 1 x FROM account_verifications WHERE user_id=?').bind(u.id).first())return;
    await limit(db,'verify-account:'+sha(u.id),3);
    if(!await emailAllowed(db,'verify',u.id)){await withheld(db,u.id,'verify_email');return;}
    const {raw,digest}=newSecret();
    await atomic(db,issue(db,u.id,'verify_email',digest,'verification_requested',mailer.mode,'',[]));
    const sending=deliver(mailer,{to:u.email,purpose:'verify_email',token:raw,expires_at:Math.floor(Date.now()/1000)+TTL.verify_email},{db,userId:u.id});
    if(defer)defer(sending);else await sending;
  }catch{/* registration already succeeded */}
}
// Read the account email BEFORE an action that ends the session; null when it cannot be read.
export async function accountEmailFor(db,token){
  try{const u=await session(db,token);return {userId:u.id,email:u.email};}catch{return null;}
}
// Security notice (password changed/reset, two-step off, new recovery codes). No secret, no action link. Best effort, bounded by priority and limiters.
export async function notifySecurityChange(db,who,purpose,mailer,defer=null){
  if(mailer?.mode!=='provider'||!who?.email)return;
  try{
    if(!await noticeAllowed(db,who.userId,sha,purpose)){await withheld(db,who.userId,purpose);return;}
    const sending=deliver(mailer,{to:who.email,purpose},{db,userId:who.userId});
    if(defer)defer(sending);else await sending;
  }catch{/* a notice never changes the outcome of the action it reports */}
}
// Supersede open challenges, then insert the new one and its audit event (one atomic batch).
const issue=(db,userId,purpose,digest,event,delivery,extraGuard,extraBinds)=>[
  db.prepare('UPDATE account_challenges SET consumed_at=unixepoch() WHERE user_id=? AND purpose=? AND consumed_at IS NULL AND '+GUARD+extraGuard).bind(userId,purpose,...extraBinds),
  db.prepare('INSERT INTO account_challenges SELECT ?,?,?,unixepoch(),unixepoch()+?,NULL WHERE '+GUARD+extraGuard).bind(digest,userId,purpose,TTL[purpose],...extraBinds),
  db.prepare('INSERT INTO account_security_events(user_id,event,delivery,created_at) SELECT user_id,?,?,unixepoch() FROM account_challenges WHERE token_hash=?').bind(event,delivery,digest)
];
export async function accountStatus(db,token,mailer=null){
  const u=await session(db,token,true);
  const v=await db.prepare('SELECT verified_at FROM account_verifications WHERE user_id=?').bind(u.id).first();
  // verification_required: the server refuses business routes until the address is confirmed (only where email delivery is configured).
  // verification_delivery: closed state code about the holder's OWN latest verification email (never an address, token or provider text).
  const mfa=await mfaStatus(db,u.id),enf=await db.prepare('SELECT enforce_privileged AS e FROM merchant_mfa_policy WHERE id=1').first('e');
  // mfa_before_business: in the verified-registration sequence the holder must turn on two-step verification before the first business exists.
  return {email:u.email,email_verified:!!v,verification_required:!v&&verificationRequired(mailer),verification_delivery:v?null:await latestDelivery(db,u.id),mfa,mfa_before_business:verificationRequired(mailer)&&enf===1&&!mfa.enrolled,session_scope:u.scope==='enrol'?'mfa_enrolment_only':'full'};
}
// A session (full or MFA-enrolment-only) is live for the account; the guard clause re-checks it inside the write batch.
const liveSession=u=>({sql:' AND EXISTS(SELECT 1 FROM '+(u.scope==='enrol'?'merchant_mfa_enrol_sessions':'sessions')+' s WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>unixepoch())',binds:[u.hash,u.id]});
export async function requestVerification(db,token,ip,mailer){
  const u=await session(db,token,true);
  await limit(db,'verify-ip:'+origin(ip),30);await limit(db,'verify-account:'+sha(u.id),3);
  if(await db.prepare('SELECT 1 x FROM account_verifications WHERE user_id=?').bind(u.id).first())return {status:'already_verified'};
  if(mailer.mode==='provider'&&!await emailAllowed(db,'verify',u.id)){await withheld(db,u.id,'verify_email');throw Error('email_unavailable');}
  const {raw,digest}=newSecret(),ls=liveSession(u);
  const r=await atomic(db,[...issue(db,u.id,'verify_email',digest,'verification_requested',mailer.mode,ls.sql,ls.binds),
    db.prepare('SELECT 1 x FROM account_challenges WHERE token_hash=?').bind(digest)]);
  if(r[3].results.length!==1)throw Error('authentication_required');
  await deliver(mailer,{to:u.email,purpose:'verify_email',token:raw,expires_at:Math.floor(Date.now()/1000)+TTL.verify_email},{db,userId:u.id});
  return {status:'accepted',delivery:mailer.mode,verification_delivery:await latestDelivery(db,u.id)};
}
// Correct a mistyped address BEFORE it was ever verified. Needs the live session AND the current password (re-checked inside the write batch),
// is rate limited per address, per origin and per day, never touches a verified account, and keeps MFA, sessions and all other data. The change is
// audited (account_email_changes) without storing either address. A second account already using the new address answers like registration does.
export async function correctEmail(db,token,password,newEmail,ip,mailer){
  const u=await session(db,token,true);
  if(await db.prepare('SELECT 1 x FROM account_verifications WHERE user_id=?').bind(u.id).first())throw Error('already_verified');
  await limit(db,'email-correct-ip:'+origin(ip),10);await limit(db,'email-correct:'+sha(u.id),3);
  const e=credentials(newEmail,'x'.repeat(12));
  if(typeof password!=='string'||password.length>256)throw Error('invalid_credentials');
  // Shares the sign-in attempt bucket, so this endpoint is no cheaper a password oracle than sign-in itself.
  await limit(db,'login-account:'+u.email,8);
  const row=await db.prepare('SELECT password_hash FROM users WHERE id=? AND '+GUARD).bind(u.id).first();
  if(!row||!/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(row.password_hash))throw Error('invalid_credentials');
  const computed=await passwordHash(password,row.password_hash.split(':')[0]);
  if(!timingSafeEqual(Buffer.from(computed),Buffer.from(row.password_hash)))throw Error('invalid_credentials');
  const recent=await db.prepare("SELECT COUNT(*) n FROM account_email_changes WHERE user_id=? AND created_at>unixepoch()-86400").bind(u.id).first();
  if(recent.n>=5)throw Error('rate_limited_or_unavailable');
  if(mailer.mode==='provider'&&!await emailAllowed(db,'verify',u.id)){await withheld(db,u.id,'verify_email');throw Error('email_unavailable');}
  const {raw,digest}=newSecret(),ls=liveSession(u);
  let r;
  try{
    r=await atomic(db,[
      db.prepare('UPDATE users SET email=? WHERE id=? AND password_hash=? AND NOT EXISTS(SELECT 1 FROM account_verifications WHERE user_id=?) AND '+GUARD+ls.sql).bind(e,u.id,row.password_hash,u.id,...ls.binds),
      db.prepare('UPDATE account_challenges SET consumed_at=unixepoch() WHERE user_id=? AND purpose=? AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM users WHERE id=? AND email=?) AND '+GUARD).bind(u.id,'verify_email',u.id,e),
      db.prepare('INSERT INTO account_challenges SELECT ?,?,?,unixepoch(),unixepoch()+?,NULL WHERE EXISTS(SELECT 1 FROM users WHERE id=? AND email=?) AND NOT EXISTS(SELECT 1 FROM account_verifications WHERE user_id=?) AND '+GUARD).bind(digest,u.id,'verify_email',TTL.verify_email,u.id,e,u.id),
      db.prepare('INSERT INTO account_email_changes(user_id,created_at) SELECT user_id,unixepoch() FROM account_challenges WHERE token_hash=?').bind(digest),
      db.prepare("INSERT INTO account_security_events(user_id,event,delivery,created_at) SELECT user_id,'verification_requested',?,unixepoch() FROM account_challenges WHERE token_hash=?").bind(mailer.mode,digest),
      db.prepare('SELECT 1 x FROM account_challenges WHERE token_hash=?').bind(digest)
    ]);
  }catch(err){
    if(String(err?.message??'').includes('UNIQUE'))throw Error('account_unavailable');
    throw err;
  }
  if(r[5].results.length!==1)throw Error('authentication_required');
  await deliver(mailer,{to:e,purpose:'verify_email',token:raw,expires_at:Math.floor(Date.now()/1000)+TTL.verify_email},{db,userId:u.id});
  return {status:'accepted',email:e,verification_delivery:await latestDelivery(db,u.id)};
}
export async function confirmVerification(db,secret,ip){
  await limit(db,'verify-confirm-ip:'+origin(ip),30);
  if(typeof secret!=='string'||!SECRET.test(secret))throw Error('invalid_recovery_token');
  const h=sha(secret);
  const r=await atomic(db,[
    db.prepare("INSERT INTO account_security_events(user_id,event,delivery,created_at) SELECT user_id,'email_verified',NULL,unixepoch() FROM account_challenges WHERE "+live('verify_email')).bind(h),
    db.prepare("INSERT INTO account_verifications SELECT user_id,unixepoch(),'email_link' FROM account_challenges WHERE "+live('verify_email')+' ON CONFLICT(user_id) DO NOTHING').bind(h),
    db.prepare('UPDATE account_challenges SET consumed_at=unixepoch() WHERE '+live('verify_email')+' RETURNING user_id').bind(h)
  ]);
  if(r[2].results.length!==1)throw Error('invalid_recovery_token');
  return {status:'email_verified'};
}
// Always the same answer for known, unknown and unverified addresses.
// Timing (NEW-TDC-07-R01): (1) known and unknown addresses run ONE batch of the same number of WRITE statements (the unknown path writes,
// touches and deletes a throw-away row), (2) delivery - the slow, provider-dependent step - is deferred past the response when a `defer`
// hook is supplied (Worker waitUntil), and (3) every request is held to a minimum wall-clock duration so residual database variance below
// that floor is not observable. This reduces the side channel; it is not a constant-time proof (see docs/NEW-TDC-07-R01-RECOVERY-TIMING.md).
export const RECOVERY_FLOOR_MS=150;
const pause=ms=>ms>0?new Promise(r=>setTimeout(r,ms)):null;
export async function requestRecovery(db,email,ip,mailer,defer=null,floorMs=RECOVERY_FLOOR_MS){
  const started=Date.now();
  await limit(db,'recovery-ip:'+origin(ip),10);
  const e=credentials(email,'x'.repeat(12));
  await limit(db,'recovery-account:'+sha(e),3);
  const user=await db.prepare('SELECT id FROM users WHERE email=? AND '+GUARD).bind(e).first();
  const {raw,digest}=newSecret();
  // Provider only: one extra read for known AND unknown addresses (same shape). An exhausted budget or per-account cap silently takes the
  // unknown-address path, so the response is identical and a mailbomb target gets no further mail.
  const permitted=mailer.mode!=='provider'||await emailAllowed(db,'recovery',user?.id);
  if(user&&permitted){
    await atomic(db,issue(db,user.id,'reset_password',digest,'recovery_requested',mailer.mode,'',[]));
    const sending=deliver(mailer,{to:e,purpose:'reset_password',token:raw,expires_at:Math.floor(Date.now()/1000)+TTL.reset_password});  // no outcome row here: recording only for known addresses would make known and unknown requests differ in shape
    if(defer)defer(sending);else await sending;
  }else{
    await atomic(db,[
      db.prepare('INSERT INTO account_recovery_noise SELECT ?,unixepoch() WHERE '+GUARD).bind(digest),
      db.prepare('UPDATE account_recovery_noise SET created_at=created_at WHERE token_hash=? AND '+GUARD).bind(digest),
      db.prepare('DELETE FROM account_recovery_noise WHERE token_hash=? AND '+GUARD).bind(digest)
    ]);
  }
  await pause(floorMs-(Date.now()-started));
  return {status:'accepted'};
}
export async function resetPassword(db,secret,next,ip,mailer=null,defer=null){
  await limit(db,'reset-ip:'+origin(ip),20);
  credentials('x@x.xx',next);
  if(typeof secret!=='string'||!SECRET.test(secret))throw Error('invalid_recovery_token');
  const h=sha(secret),fresh=await passwordHash(next);
  const who=mailer?.mode==='provider'?await db.prepare('SELECT u.id userId,u.email email FROM users u WHERE u.id=(SELECT user_id FROM account_challenges WHERE '+live('reset_password')+')').bind(h).first().catch(()=>null):null;
  const owner="(SELECT user_id FROM account_challenges WHERE "+live('reset_password')+")";
  const r=await atomic(db,[
    db.prepare('UPDATE users SET password_hash=? WHERE id='+owner+' AND '+GUARD).bind(fresh,h),
    db.prepare("INSERT INTO account_verifications SELECT user_id,unixepoch(),'password_reset' FROM account_challenges WHERE "+live('reset_password')+' ON CONFLICT(user_id) DO NOTHING').bind(h),
    db.prepare('DELETE FROM sessions WHERE user_id='+owner).bind(h),
    db.prepare("INSERT INTO account_security_events(user_id,event,delivery,created_at) SELECT user_id,'password_reset',NULL,unixepoch() FROM account_challenges WHERE "+live('reset_password')).bind(h),
    // Close the user's other open challenges only when this exact reset token is live (a failed or foreign token closes nothing).
    db.prepare('UPDATE account_challenges SET consumed_at=unixepoch() WHERE consumed_at IS NULL AND token_hash<>? AND user_id='+owner).bind(h,h),
    db.prepare('UPDATE account_challenges SET consumed_at=unixepoch() WHERE '+live('reset_password')+' RETURNING user_id').bind(h)
  ]);
  if(r[5].results.length!==1)throw Error('invalid_recovery_token');
  await notifySecurityChange(db,who,'password_reset_done',mailer,defer);
  return {status:'password_reset',sessions_revoked:true};
}
