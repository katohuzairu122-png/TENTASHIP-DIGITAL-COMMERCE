// TCDC-FINAL-R01A: free-onboarding entitlement policy. Free access is a recorded grant, never a payment, price, plan or subscription.
import {atomic} from './commercial-d1.mjs';
import {need} from './onboarding-d1.mjs';
import {namedGovernanceScope} from './institutional-mfa-d1.mjs';
const FIELDS=['enabled','listing_limit','orders','requests'];
const clean=x=>{need(typeof x==='string'&&x.trim()&&[...x.trim()].length<=120&&!/[\x00-\x1f\ud800-\udfff]/u.test(x),'invalid_free_policy');return x.trim();};
const shape=r=>({enabled:!!r.enabled,listing_limit:r.listing_limit,orders:!!r.orders,requests:!!r.requests,revision:r.revision,price:null,billing_live:false,payment_collected:false});
export async function freeOnboardingPolicy(db,key,token){
 const s=await namedGovernanceScope(db,key,token,'pcom.write');
 const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare("SELECT * FROM free_onboarding_policy WHERE id=1 AND "+s.sql).bind(...s.args),db.prepare("SELECT (SELECT COUNT(*) FROM free_onboarding_grants) grants,(SELECT COUNT(*) FROM pcom_profiles p WHERE NOT EXISTS(SELECT 1 FROM free_onboarding_grants g WHERE g.business_id=p.business_id)) ungranted WHERE "+s.sql).bind(...s.args)]);
 need(r[0].results.length===1&&r[1].results.length===1&&r[2].results.length===1,'platform_authentication_required');
 return {...shape(r[1].results[0]),grants:r[2].results[0].grants,enrolled_without_grant:r[2].results[0].ungranted};
}
// Changing the policy affects only profiles created afterwards plus the live enable switch; recorded grants and history stay immutable.
export async function setFreeOnboardingPolicy(db,key,token,d){
 // Authorize first: a caller without named platform authority learns nothing about the expected body shape (TCDC-FINAL-CLOSURE-01).
 const s=await namedGovernanceScope(db,key,token,'pcom.write');
 need(d&&typeof d==='object'&&FIELDS.every(k=>Object.hasOwn(d,k))&&Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=1,'invalid_free_policy');
 need(typeof d.enabled==='boolean'&&typeof d.orders==='boolean'&&typeof d.requests==='boolean'&&Number.isSafeInteger(d.listing_limit)&&d.listing_limit>=1&&d.listing_limit<=200,'invalid_free_policy');
 const reason=clean(d.reason),snap=JSON.stringify({enabled:+d.enabled,listing_limit:d.listing_limit,orders:+d.orders,requests:+d.requests}),next=d.expected_revision+1;
 const r=await atomic(db,[
  db.prepare("UPDATE free_onboarding_policy SET enabled=?,listing_limit=?,orders=?,requests=?,revision=revision+1,updated_at=unixepoch() WHERE id=1 AND revision=? AND "+s.sql+" RETURNING revision").bind(+d.enabled,d.listing_limit,+d.orders,+d.requests,d.expected_revision,...s.args),
  db.prepare("INSERT INTO free_onboarding_policy_events SELECT revision,?,?,?,unixepoch() FROM free_onboarding_policy WHERE id=1 AND revision=? AND NOT EXISTS(SELECT 1 FROM free_onboarding_policy_events e WHERE e.revision=free_onboarding_policy.revision) AND "+s.sql).bind(s.actor,reason,snap,next,...s.args),
  db.prepare("SELECT * FROM free_onboarding_policy WHERE id=1 AND revision=? AND "+s.sql).bind(next,...s.args)]);
 need(r[0].results.length===1&&r[2].results.length===1,'free_policy_stale');
 return shape(r[2].results[0]);
}
