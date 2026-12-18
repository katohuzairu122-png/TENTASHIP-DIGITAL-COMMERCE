// Trusted synthetic OS commands; no public issuance or disable route.
import {randomBytes,createHash,scrypt} from 'node:crypto';
import {promisify} from 'node:util';
import {GUARD,atomic,randomId,requireId} from './commercial-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
const derive=promisify(scrypt),sha=x=>createHash('sha256').update(x).digest('hex'),secret=()=>randomBytes(32).toString('base64url');
const roles=new Set(['operator','auditor','incident_responder','privacy_reviewer','audit_reviewer']);
function need(x){if(!x)throw Error('institutional_enrollment_unavailable');}
const event="INSERT INTO institutional_identity_events SELECT ?,id,?,?,revision,unixepoch() FROM institutional_accounts WHERE id=? AND changes()=1";
export async function issueInstitutionalLocal(db,email,label,role){
 need(typeof email==='string'&&email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())&&typeof label==='string'&&label.trim().length>0&&label.trim().length<=120&&!/[\x00-\x1f\x7f]/.test(label+email)&&roles.has(role));
 const id=randomId(),key=secret();
 const r=await atomic(db,[db.prepare("INSERT INTO institutional_accounts SELECT ?,?,?,?,'pending_enrollment',NULL,?,unixepoch()+900,1,unixepoch() WHERE "+GUARD+" AND (SELECT COUNT(*) FROM institutional_accounts)<1000 ON CONFLICT(email) DO NOTHING RETURNING enrollment_expires_at").bind(id,email.trim().toLowerCase(),label.trim(),role,sha(key)),db.prepare(event).bind(randomId(),'local_os','account.issue',id)]);
 need(r[0].results.length===1);return {id,enrollment:key,expires_at:r[0].results[0].enrollment_expires_at,revision:1,state:'pending_enrollment',access_enabled:false};
}
export async function reissueInstitutionalLocal(db,id,revision){
 requireId(id);need(Number.isSafeInteger(revision)&&revision>=1);const key=secret();
 const r=await atomic(db,[db.prepare("UPDATE institutional_accounts SET enrollment_hash=?,enrollment_expires_at=unixepoch()+900,revision=revision+1 WHERE id=? AND revision=? AND state='pending_enrollment' AND "+GUARD+" RETURNING enrollment_expires_at").bind(sha(key),id,revision),db.prepare(event).bind(randomId(),'local_os','account.reissue',id)]);
 need(r[0].results.length===1);return {id,enrollment:key,expires_at:r[0].results[0].enrollment_expires_at,revision:revision+1,access_enabled:false};
}
export async function confirmInstitutionalEnrollment(db,key,password,ip){
 await limitRequests(db,'institutional-enroll-ip:'+trustedOrigin(ip),30);
 need(typeof key==='string'&&/^[A-Za-z0-9_-]{43}$/.test(key)&&typeof password==='string'&&[...password].length>=12&&[...password].length<=128&&!/[\ud800-\udfff]/u.test(password));
 const hash=sha(key),a=await db.prepare("SELECT id,revision FROM institutional_accounts WHERE enrollment_hash=? AND state='pending_enrollment' AND enrollment_expires_at>unixepoch() AND "+GUARD).bind(hash).first();need(a);
 await limitRequests(db,'institutional-enroll-account:'+a.id,8);
 const salt=randomBytes(16),ph=salt.toString('hex')+':'+(await derive(password,salt,32,{N:16384,r:8,p:1,maxmem:32*1024*1024})).toString('hex');
 const r=await atomic(db,[db.prepare("UPDATE institutional_accounts SET state='pending_mfa',password_hash=?,enrollment_hash=NULL,enrollment_expires_at=NULL,revision=revision+1 WHERE id=? AND revision=? AND enrollment_hash=? AND enrollment_expires_at>unixepoch() AND state='pending_enrollment' AND "+GUARD+" RETURNING revision").bind(ph,a.id,a.revision,hash),db.prepare(event).bind(randomId(),a.id,'account.enrollment_confirm',a.id)]);
 need(r[0].results.length===1);return {id:a.id,state:'pending_mfa',revision:a.revision+1,access_enabled:false,production_email_verified:false};
}
export async function disableInstitutionalLocal(db,id,revision){
 requireId(id);need(Number.isSafeInteger(revision)&&revision>=1);const witness=randomId(),guard="EXISTS(SELECT 1 FROM institutional_identity_events WHERE id=? AND account_id=?)";
 const r=await atomic(db,[db.prepare("UPDATE institutional_accounts SET state='disabled',password_hash=NULL,enrollment_hash=NULL,enrollment_expires_at=NULL,revision=revision+1 WHERE id=? AND revision=? AND state<>'disabled' AND "+GUARD+" RETURNING revision").bind(id,revision),db.prepare(event).bind(witness,'local_os','account.disable',id),db.prepare("DELETE FROM institutional_sessions WHERE account_id=? AND "+guard).bind(id,witness,id),db.prepare("DELETE FROM institutional_mfa_factors WHERE account_id=? AND "+guard).bind(id,witness,id)]);
 need(r[0].results.length===1);return {id,state:'disabled',revision:revision+1,access_enabled:false};
}
