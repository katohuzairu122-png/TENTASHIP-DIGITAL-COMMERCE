// NEW-TDC-07-R01: merchant MFA custody operations — versioned key rotation (re-wrap) and operator-attested factor reset.
// These are trusted-operator procedures that need both the old and new key material, so they are library/CLI functions,
// not public HTTP routes. Output never contains keys, TOTP seeds or recovery codes.
import {randomBytes} from 'node:crypto';
import {openSeed,sealSeed,seedVersion} from './mfa-core-d1.mjs';
const hex2buf=h=>{const b=Buffer.from(h,'hex');return b.buffer.slice(b.byteOffset,b.byteOffset+b.length);};
const ID=/^[a-f0-9]{32}$/;
// Counts sealed seeds by key version and counts those the current ring cannot open (missing key or tampering).
export async function custodyStatus(db,ring){
  const rows=(await db.prepare('SELECT user_id,hex(encrypted_seed) seed FROM merchant_mfa_factors').all()).results;
  const byVersion={};let unreadable=0;
  for(const r of rows){const v=seedVersion(r.seed);byVersion[v]=(byVersion[v]||0)+1;try{openSeed(ring,r.user_id,r.seed).fill(0);}catch{unreadable++;}}
  return {active_version:ring.active,factors:rows.length,by_version:byVersion,unreadable,rotation_complete:rows.every(r=>seedVersion(r.seed)===ring.active)&&unreadable===0};
}
// Pure plan: re-seal every factor not yet on the active version. Unopenable factors are reported, never skipped silently.
export function planRewrap(rows,ring){
  const plan=[],failed=[];
  for(const r of rows){
    if(!ID.test(r.user_id)||!/^[0-9a-f]{98}$/i.test(r.seed)){failed.push(String(r.user_id));continue;}
    if(seedVersion(r.seed)===ring.active)continue;
    try{const seed=openSeed(ring,r.user_id,r.seed),sealed=Buffer.from(sealSeed(ring,r.user_id,seed)).toString('hex');seed.fill(0);
      plan.push({user_id:r.user_id,old:r.seed.toLowerCase(),next:sealed,event_id:randomBytes(16).toString('hex'),version:ring.active});}
    catch{failed.push(r.user_id);}
  }
  return {plan,failed};
}
const STMT={
  update:"UPDATE merchant_mfa_factors SET encrypted_seed=? WHERE user_id=? AND lower(hex(encrypted_seed))=?",
  event:"INSERT INTO merchant_mfa_custody_events(id,user_id,event,key_version,created_at) SELECT ?,?,'custody_rewrap',?,unixepoch() WHERE changes()=1"
};
// Applies the plan; each factor changes only if its sealed bytes are still what was planned (witness), together with its immutable event.
export async function rewrapFactors(db,ring,{limit=100}={}){
  const rows=(await db.prepare('SELECT user_id,hex(encrypted_seed) seed FROM merchant_mfa_factors WHERE hex(substr(encrypted_seed,1,1))<>? LIMIT ?').bind(ring.active.toString(16).toUpperCase().padStart(2,'0'),limit).all()).results;
  const {plan,failed}=planRewrap(rows,ring);let rewrapped=0;
  for(const p of plan){
    const r=await db.batch([db.prepare(STMT.update+' RETURNING user_id').bind(hex2buf(p.next),p.user_id,p.old),db.prepare(STMT.event).bind(p.event_id,p.user_id,p.version)]);
    if(r[0].results.length===1)rewrapped++;
  }
  return {rewrapped,failed:failed.length,limit};
}
// SQL text for an owner-authorized `wrangler d1 execute --file` run. Single-line statements; the event follows its update via changes().
export function sqlForRewrap(plan){
  return plan.flatMap(p=>[
    `UPDATE merchant_mfa_factors SET encrypted_seed=X'${p.next}' WHERE user_id='${p.user_id}' AND lower(hex(encrypted_seed))='${p.old}';`,
    `INSERT INTO merchant_mfa_custody_events(id,user_id,event,key_version,created_at) SELECT '${p.event_id}','${p.user_id}','custody_rewrap',${p.version},unixepoch() WHERE changes()=1;`
  ]).join('\n')+'\n';
}
// Recovery when a sealing key is lost or an account is locked out: operator-attested, after out-of-band identity verification.
// Removes the factor and recovery codes and revokes every session; the user then signs in with the password only. Privileged accounts
// receive an enrolment-only session while the policy is enforced, so the reset never yields an unenrolled privileged session.
export function sqlForFactorReset(userId,eventId=randomBytes(16).toString('hex')){
  if(!ID.test(userId)||!ID.test(eventId))throw Error('invalid_user');
  const w=`EXISTS(SELECT 1 FROM merchant_mfa_custody_events e WHERE e.id='${eventId}')`;
  return [
    `INSERT INTO merchant_mfa_custody_events(id,user_id,event,key_version,created_at) SELECT '${eventId}',user_id,'factor_reset',0,unixepoch() FROM merchant_mfa_factors WHERE user_id='${userId}';`,
    `DELETE FROM merchant_mfa_recovery_codes WHERE user_id='${userId}' AND ${w};`,
    `DELETE FROM merchant_mfa_enrol_sessions WHERE user_id='${userId}' AND ${w};`,
    `DELETE FROM sessions WHERE user_id='${userId}' AND ${w};`,
    `DELETE FROM merchant_mfa_factors WHERE user_id='${userId}' AND ${w};`
  ].join('\n')+'\n';
}
