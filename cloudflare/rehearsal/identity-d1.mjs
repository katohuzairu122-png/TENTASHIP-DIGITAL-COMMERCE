// Synthetic Node runtime only. Python-compatible password custody.
import {randomBytes,scrypt,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {GUARD,atomic,randomId,hashToken} from './commercial-d1.mjs';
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
export async function loginMerchant(db,email,password,ip){
  await limit(db,'login-ip:'+origin(ip),30);
  const e=credentials(email,password);
  await limit(db,'login-account:'+e,8);
  const user=await db.prepare('SELECT id,password_hash FROM users WHERE email=? AND '+GUARD).bind(e).first();
  const valid=!!user&&validHash.test(user.password_hash);
  const stored=valid?user.password_hash:'0'.repeat(32)+':'+'0'.repeat(64);
  const computed=await passwordHash(password,stored.split(':')[0]);
  if(!timingSafeEqual(Buffer.from(computed),Buffer.from(stored))||!valid)throw Error('invalid_credentials');
  const token=randomBytes(32).toString('base64url'),hash=await hashToken(token);
  const results=await atomic(db,[
    db.prepare('DELETE FROM sessions WHERE expires_at<=unixepoch() AND '+GUARD),
    db.prepare('INSERT INTO sessions SELECT ?,id,unixepoch()+3600 FROM users WHERE id=? AND password_hash=? AND '+GUARD+' RETURNING expires_at').bind(hash,user.id,stored)
  ]);
  if(results[1].results.length!==1)throw Error('invalid_credentials');
  return {access_token:token,token_type:'Bearer',expires_at:results[1].results[0].expires_at};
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

export {limit as limitRequests,origin as trustedOrigin};

export {credentials,passwordHash};
