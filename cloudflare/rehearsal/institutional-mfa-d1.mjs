// Isolated Node/Miniflare named MFA login and governance. Explicit factor authorization,
// setup and confirmation. No HTTP route or production authority.
import {createHash,createHmac,createDecipheriv,createCipheriv,randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {GUARD,atomic,randomId,requireId} from './commercial-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
const derive=promisify(scrypt),sha=v=>createHash('sha256').update(v).digest('hex');
const MODE="EXISTS(SELECT 1 FROM system_metadata WHERE key='institutional_authority_mode' AND value='named_mfa_v1')";
const ABSENT="NOT EXISTS(SELECT 1 FROM system_metadata WHERE key='institutional_authority_mode')";
function need(ok,code='institutional_unavailable'){if(!ok)throw Error(code);}
function custody(key,id,hex){
  need(Buffer.isBuffer(key)&&key.length===32&&typeof hex==='string'&&/^[0-9a-f]{98}$/i.test(hex));
  const raw=Buffer.from(hex,'hex');need(raw[0]===1);
  try{const d=createDecipheriv('aes-256-gcm',key,raw.subarray(1,13));d.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+id));d.setAuthTag(raw.subarray(33));return Buffer.concat([d.update(raw.subarray(13,33)),d.final()]);}catch{throw Error('institutional_unavailable');}
}
function counterFor(seed,code,now,last){
  if(typeof code!=='string'||!/^[0-9]{6}$/.test(code))return null;
  let result=null;
  for(let n=Math.max(0,Math.floor(now/30)-1);n<=Math.floor(now/30)+1;n++){
    const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const mac=createHmac('sha1',seed).update(b).digest(),offset=mac[19]&15;
    const value=String((mac.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
    if(timingSafeEqual(Buffer.from(value),Buffer.from(code))&&n>last)result=n;
  }
  return result;
}
async function primary(db,email,password,ip){
  need(typeof email==='string'&&email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())&&!/[\x00-\x1f\ud800-\udfff]/u.test(email)&&typeof password==='string'&&[...password].length>=12&&[...password].length<=128&&!/[\ud800-\udfff]/u.test(password),'invalid_credentials');
  email=email.trim().toLowerCase();
  await limitRequests(db,'institutional-mfa-ip:'+trustedOrigin(ip),30);
  await limitRequests(db,'institutional-mfa-account:'+email,10);
  const a=await db.prepare("SELECT a.id,a.password_hash,a.revision,a.state,f.state factor_state,hex(f.encrypted_seed) seed,f.last_counter,f.setup_hash,f.setup_expires_at FROM institutional_accounts a LEFT JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE a.email=? AND "+GUARD).bind(email).first();
  const valid=typeof a?.password_hash==='string'&&/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(a.password_hash),stored=valid?a.password_hash:'0'.repeat(32)+':'+'0'.repeat(64),[salt,digest]=stored.split(':');
  const actual=await derive(password,Buffer.from(salt,'hex'),32,{N:16384,r:8,p:1,maxmem:32*1024*1024});
  need(timingSafeEqual(actual,Buffer.from(digest,'hex'))&&valid&&a.state==='pending_mfa' ,'invalid_credentials');
  return {...a,stored};
}
export async function loginInstitutional(db,key,email,password,code,ip){
  const a=await primary(db,email,password,ip),stored=a.stored;
  need(a.factor_state==='confirmed','invalid_credentials');
  const seed=custody(key,a.id,a.seed),n=counterFor(seed,code,Math.floor(Date.now()/1000),a.last_counter);seed.fill(0);
  need(n!==null,'invalid_credentials');
  const raw='tcdc_inst_'+randomBytes(32).toString('base64url'),h=sha(raw),event=randomId();
  // Witness inserted only if all verified inputs, factor bytes, replay fence
  // and the time window still hold inside the serialized transaction.
  const witness="EXISTS(SELECT 1 FROM institutional_auth_events e WHERE e.id=? AND e.account_id=?)";
  const r=await atomic(db,[
    db.prepare("INSERT INTO institutional_auth_events SELECT ?,a.id,'session.issue',unixepoch() FROM institutional_accounts a JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE a.id=? AND a.revision=? AND a.password_hash=? AND a.state='pending_mfa' AND f.state='confirmed' AND hex(f.encrypted_seed)=? AND f.last_counter<? AND ? BETWEEN CAST(unixepoch()/30 AS INTEGER)-1 AND CAST(unixepoch()/30 AS INTEGER)+1 AND "+GUARD+" AND ("+MODE+" OR "+ABSENT+")").bind(event,a.id,a.revision,stored,a.seed,n,n),
    db.prepare("UPDATE institutional_mfa_factors SET last_counter=? WHERE account_id=? AND "+witness).bind(n,a.id,event,a.id),
    db.prepare("DELETE FROM institutional_sessions WHERE (account_id=? OR expires_at<=unixepoch()) AND "+witness).bind(a.id,event,a.id),
    db.prepare("INSERT INTO institutional_sessions SELECT ?,a.id,a.revision,e.created_at,e.created_at+900 FROM institutional_accounts a JOIN institutional_auth_events e ON e.account_id=a.id WHERE e.id=? AND a.id=?").bind(h,event,a.id),
    db.prepare("SELECT expires_at,("+MODE+") AS enabled FROM institutional_sessions WHERE token_hash=?").bind(h)
  ]);
  need(r[4].results.length===1,'invalid_credentials');
  const row=r[4].results[0];return {access_token:raw,token_type:'Bearer',expires_at:row.expires_at,platform_authority:!!row.enabled};
}
const session="SELECT a.id,a.role,a.revision,hex(f.encrypted_seed) seed,s.expires_at FROM institutional_sessions s JOIN institutional_accounts a ON a.id=s.account_id JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE s.token_hash=? AND s.expires_at>unixepoch() AND s.account_revision=a.revision AND a.state='pending_mfa' AND f.state='confirmed' AND "+GUARD;
async function checked(db,key,token){
  need(typeof token==='string'&&/^tcdc_inst_[A-Za-z0-9_-]{43}$/.test(token),'platform_authentication_required');
  const h=sha(token),a=await db.prepare(session).bind(h).first();need(a,'platform_authentication_required');custody(key,a.id,a.seed).fill(0);
  return {h,a};
}
const guard="EXISTS(SELECT 1 FROM ("+session+") x WHERE x.id=? AND x.revision=? AND x.seed=? AND x.role='operator')";
export async function activateNamedAuthority(db,key,token){
  const {h,a}=await checked(db,key,token),actor='institutional:'+a.id;
  const r=await atomic(db,[
    db.prepare("INSERT INTO system_metadata SELECT 'institutional_authority_mode','named_mfa_v1' WHERE "+ABSENT+" AND "+guard+" RETURNING value").bind(h,a.id,a.revision,a.seed),
    db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,'authority.named_mfa.enable','institutional_authority_mode','Synthetic named MFA authority enabled',unixepoch() WHERE changes()=1").bind(actor),
    db.prepare("UPDATE platform_credentials SET revoked_at=unixepoch() WHERE revoked_at IS NULL AND changes()=1")
  ]);
  need(r[0].results.length===1,'transition_not_allowed');return {mode:'named_mfa_v1',legacy_revoked:r[2].meta.changes,production_authorized:false};
}
export async function changeNamedControls(db,key,token,expected,orders,requests,reason){
  need(Number.isSafeInteger(expected)&&expected>=0&&typeof orders==='boolean'&&typeof requests==='boolean'&&typeof reason==='string'&&reason.trim()&&[...reason.trim()].length<=120&&!/[\x00-\x1f\ud800-\udfff]/u.test(reason),'invalid_controls');
  const {h,a}=await checked(db,key,token),actor='institutional:'+a.id;
  const r=await atomic(db,[
    db.prepare("UPDATE platform_controls SET orders_paused=?,requests_paused=?,revision=revision+1 WHERE id=1 AND revision=? AND "+MODE+" AND "+guard+" RETURNING revision").bind(+orders,+requests,expected,h,a.id,a.revision,a.seed),
    db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,'controls.change',?,?,unixepoch() WHERE changes()=1").bind(actor,'orders='+Number(orders)+',requests='+Number(requests),reason.trim())
  ]);
  need(r[0].results.length===1,'platform_forbidden_or_stale');return r[0].results[0];
}
export async function logoutInstitutional(db,key,token){
  const {h,a}=await checked(db,key,token);
  const r=await atomic(db,[
    db.prepare("DELETE FROM institutional_sessions WHERE token_hash=? AND EXISTS(SELECT 1 FROM ("+session+") x WHERE x.id=? AND x.revision=? AND x.seed=?) RETURNING account_id").bind(h,h,a.id,a.revision,a.seed),
    db.prepare("INSERT INTO institutional_auth_events SELECT ?,?,'session.revoke',unixepoch() WHERE changes()=1").bind(randomId(),a.id)
  ]);
  need(r[0].results.length===1,'platform_authentication_required');return {status:'revoked'};
}

const challenge=x=>{need(typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x),'invalid_credentials');return sha(x);};
const fresh=()=>randomBytes(32).toString('base64url');
const current="EXISTS(SELECT 1 FROM institutional_accounts a WHERE a.id=institutional_mfa_factors.account_id AND a.state='pending_mfa' AND a.revision=? AND a.password_hash=?)";
const authEvent="INSERT INTO institutional_auth_events SELECT ?,?,?,unixepoch() WHERE changes()=1";
// Trusted local OS operation: never replace a confirmed factor.
export async function authorizeInstitutionalFactorLocal(db,account){
  requireId(account);const key=fresh();
  const r=await atomic(db,[
    db.prepare("INSERT INTO institutional_mfa_factors SELECT id,'authorized',NULL,?,unixepoch()+600,NULL,-1 FROM institutional_accounts WHERE id=? AND state='pending_mfa' AND "+GUARD+" ON CONFLICT(account_id) DO UPDATE SET state='authorized',encrypted_seed=NULL,setup_hash=excluded.setup_hash,setup_expires_at=excluded.setup_expires_at,confirmed_at=NULL,last_counter=-1 WHERE institutional_mfa_factors.state<>'confirmed' AND institutional_mfa_factors.setup_expires_at<=unixepoch() RETURNING setup_expires_at").bind(sha(key),account),
    db.prepare(authEvent).bind(randomId(),account,'factor.authorize')
  ]);
  need(r[0].results.length===1,'transition_not_allowed');return {authorization:key,expires_at:r[0].results[0].setup_expires_at,access_enabled:false};
}
function base32(seed){
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,value=0,out='';
  for(const b of seed){value=(value<<8)|b;bits+=8;while(bits>=5){bits-=5;out+=alphabet[(value>>>bits)&31];}}
  if(bits)out+=alphabet[(value<<(5-bits))&31];return out;
}
export async function startInstitutionalFactor(db,key,email,password,authorization,ip){
  const a=await primary(db,email,password,ip),hash=challenge(authorization);
  need(Buffer.isBuffer(key)&&key.length===32);
  const seed=randomBytes(20),nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce),token=fresh();
  c.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+a.id));
  const encrypted=Buffer.concat([Buffer.from([1]),nonce,c.update(seed),c.final(),c.getAuthTag()]),encoded=base32(seed);seed.fill(0);
  const r=await atomic(db,[
    db.prepare("UPDATE institutional_mfa_factors SET state='pending',encrypted_seed=?,setup_hash=?,setup_expires_at=unixepoch()+600 WHERE account_id=? AND state='authorized' AND setup_hash=? AND setup_expires_at>unixepoch() AND "+current+" AND "+GUARD+" RETURNING setup_expires_at").bind(Array.from(encrypted),sha(token),a.id,hash,a.revision,a.password_hash),
    db.prepare(authEvent).bind(randomId(),a.id,'factor.start')
  ]);
  need(r[0].results.length===1,'invalid_credentials');
  return {seed_base32:encoded,confirmation:token,expires_at:r[0].results[0].setup_expires_at,period:30,digits:6,algorithm:'SHA1',access_enabled:false};
}
export async function confirmInstitutionalFactor(db,key,email,password,confirmation,code,ip){
  const a=await primary(db,email,password,ip),hash=challenge(confirmation);
  need(a.factor_state==='pending'&&a.setup_hash===hash&&a.setup_expires_at>Math.floor(Date.now()/1000),'invalid_credentials');
  const seed=custody(key,a.id,a.seed),n=counterFor(seed,code,Math.floor(Date.now()/1000),-1);seed.fill(0);
  need(n!==null,'invalid_credentials');
  const r=await atomic(db,[
    db.prepare("UPDATE institutional_mfa_factors SET state='confirmed',setup_hash=NULL,setup_expires_at=NULL,confirmed_at=unixepoch(),last_counter=? WHERE account_id=? AND state='pending' AND setup_hash=? AND setup_expires_at>unixepoch() AND hex(encrypted_seed)=? AND ? BETWEEN CAST(unixepoch()/30 AS INTEGER)-1 AND CAST(unixepoch()/30 AS INTEGER)+1 AND "+current+" AND "+GUARD+" RETURNING account_id").bind(n,a.id,hash,a.seed,n,a.revision,a.password_hash),
    db.prepare(authEvent).bind(randomId(),a.id,'factor.confirm')
  ]);
  need(r[0].results.length===1,'invalid_credentials');return {mfa_enrolled:true,access_enabled:false,login_required:true};
}
const readScopes=['overview.read','controls.read','businesses.read','incidents.read','audit.read','privacy.read','policies.read'];
const scopes={operator:[...readScopes,'controls.write','businesses.write','incidents.write','privacy.write','policies.write','policy_review.write','pcom.write'],auditor:readScopes,incident_responder:['incidents.read','incidents.write'],privacy_reviewer:['privacy.read','privacy.write','policies.read','policy_review.write'],audit_reviewer:['audit.read']};
export async function institutionalSessionStatus(db,key,token){
  const {h,a}=await checked(db,key,token);
  const row=await db.prepare("SELECT a.id,a.email,a.label,a.role,x.expires_at,("+MODE+") AS enabled FROM ("+session+") x JOIN institutional_accounts a ON a.id=x.id WHERE x.id=? AND x.revision=? AND x.seed=? AND ("+MODE+" OR "+ABSENT+")").bind(h,a.id,a.revision,a.seed).first();
  need(row,'platform_authentication_required');const {enabled,...safe}=row;
  return {...safe,mfa_authenticated:true,scope:'institutional.session.self',platform_authority:!!enabled,permissions:enabled?[...scopes[row.role]].sort():[]};
}
