// Isolated Node/Miniflare named MFA login and governance. Existing confirmed
// factors only. No enrollment bypass, HTTP route or production authority.
import {createHash,createHmac,createDecipheriv,randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {GUARD,atomic,randomId} from './commercial-d1.mjs';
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
export async function loginInstitutional(db,key,email,password,code,ip){
  need(typeof email==='string'&&email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())&&!/[\x00-\x1f\ud800-\udfff]/u.test(email)&&typeof password==='string'&&[...password].length>=12&&[...password].length<=128&&!/[\ud800-\udfff]/u.test(password),'invalid_credentials');
  email=email.trim().toLowerCase();
  await limitRequests(db,'institutional-mfa-ip:'+trustedOrigin(ip),30);
  await limitRequests(db,'institutional-mfa-account:'+email,10);
  const a=await db.prepare("SELECT a.id,a.password_hash,a.revision,a.state,f.state factor_state,hex(f.encrypted_seed) seed,f.last_counter FROM institutional_accounts a LEFT JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE a.email=? AND "+GUARD).bind(email).first();
  const valid=typeof a?.password_hash==='string'&&/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(a.password_hash),stored=valid?a.password_hash:'0'.repeat(32)+':'+'0'.repeat(64),[salt,digest]=stored.split(':');
  const actual=await derive(password,Buffer.from(salt,'hex'),32,{N:16384,r:8,p:1,maxmem:32*1024*1024});
  need(timingSafeEqual(actual,Buffer.from(digest,'hex'))&&valid&&a.state==='pending_mfa'&&a.factor_state==='confirmed','invalid_credentials');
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
