// Review-only governance, original schema. All writes are transactionally
// scoped to a live owner session or a custody-verified named MFA role.
import {createHash} from 'node:crypto';
import {AUTH,atomic,hashToken,requireId,randomId} from './commercial-d1.mjs';
import {namedGovernanceScope} from './institutional-mfa-d1.mjs';
import {label,need} from './onboarding-d1.mjs';
const owner=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'");
const kinds=['access','correction','erasure','retention_review'];
const validRev=n=>Number.isSafeInteger(n)&&n>=1;
const digest=x=>createHash('sha256').update(x).digest('hex');
function canonical(v){if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>canonical(k)+':'+canonical(v[k])).join(',')+'}';return JSON.stringify(v).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));}
const audit=(db,s,action,id,reason)=>db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,?,?,?,unixepoch() WHERE changes()=1").bind(s.actor,action,id,reason);
async function allowedRead(db,s,queries){
 const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),...queries]);need(r[0].results.length===1,'platform_forbidden');return r.slice(1).map(x=>x.results);
}
export async function privacyCases(db,key,t,b,target,d=null){
 if(target)requireId(target);
 const fields="id,business_id,kind,state,revision,created_at,updated_at";
 if(b!==null){
  requireId(b);const h=await hashToken(t),a=randomId();
  if(d===null){const r=await atomic(db,[db.prepare(owner).bind(b,h),db.prepare("SELECT "+fields+" FROM privacy_cases WHERE business_id=? AND EXISTS("+owner+") ORDER BY created_at DESC,id LIMIT 100").bind(b,b,h)]);need(r[0].results.length===1,'not_found');return {items:r[1].results,limit:100,execution_enabled:false};}
  if(!target){
   need(kinds.includes(d.kind),'invalid_case');const id=randomId();
   const r=await atomic(db,[
   db.prepare("INSERT INTO privacy_cases SELECT ?,?,a.user_id,?,'submitted',1,unixepoch(),unixepoch() FROM ("+owner+") a WHERE (SELECT COUNT(*) FROM privacy_cases WHERE business_id=? AND state IN ('submitted','in_review'))<20 RETURNING id,state,revision").bind(id,b,d.kind,b,h,b),
   db.prepare("INSERT INTO identity_audit SELECT ?,?,requested_by,'privacy.submit',id,unixepoch() FROM privacy_cases WHERE id=? AND business_id=? AND changes()=1").bind(a,b,id,b)
   ]);need(r[0].results.length===1,'privacy_unavailable');return {...r[0].results[0],execution_enabled:false};
  }
  need(d.state==='withdrawn'&&validRev(d.expected_revision),'invalid_case');
  const r=await atomic(db,[
   db.prepare("UPDATE privacy_cases SET state='withdrawn',revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND revision=? AND state='submitted' AND requested_by IN ("+owner+") RETURNING id,state,revision").bind(b,target,d.expected_revision,b,h),
   db.prepare("INSERT INTO identity_audit SELECT ?,?,requested_by,'privacy.withdraw',id,unixepoch() FROM privacy_cases WHERE id=? AND business_id=? AND changes()=1").bind(a,b,target,b)
  ]);need(r[0].results.length===1,'privacy_unavailable');return {...r[0].results[0],execution_enabled:false};
 }
 const s=await namedGovernanceScope(db,key,t,d===null?'privacy.read':'privacy.write');
 if(d===null){const [items]=await allowedRead(db,s,[db.prepare("SELECT "+fields+" FROM privacy_cases WHERE "+s.sql+" ORDER BY created_at DESC,id LIMIT 100").bind(...s.args)]);return {items,limit:100,execution_enabled:false};}
 need(target&&validRev(d.expected_revision)&&['in_review','closed_without_action'].includes(d.state),'invalid_case');
 const reason=label(d.reason),from=d.state==='in_review'?'submitted':'in_review';
 const r=await atomic(db,[db.prepare("UPDATE privacy_cases SET state=?,revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND state=? AND "+s.sql+" RETURNING id,state,revision").bind(d.state,target,d.expected_revision,from,...s.args),audit(db,s,'privacy.'+d.state,target,reason)]);
 need(r[0].results.length===1,'privacy_unavailable');return {...r[0].results[0],execution_enabled:false};
}
export async function policyDrafts(db,key,t,d=null){
 const s=await namedGovernanceScope(db,key,t,d===null?'policies.read':'policies.write');
 if(d===null){const [items]=await allowedRead(db,s,[db.prepare("SELECT id,kind,region,version,content,content_sha256,created_at FROM policy_drafts WHERE "+s.sql+" ORDER BY created_at DESC,version DESC,id DESC LIMIT 100").bind(...s.args)]);return {items,status:'draft_only',legal_review:false};}
 need(['terms','privacy','retention','regulatory'].includes(d.kind)&&['KW','US','UG','GB','AE','SA','FR','JP','DE','ES','KE','TZ','GLOBAL'].includes(d.region),'invalid_policy_scope');
 need(typeof d.content==='string'&&[...d.content.trim()].length>=1&&[...d.content].length<=4000&&!/[\x00-\x08\x0b-\x1f\ud800-\udfff]/u.test(d.content),'invalid_policy_content');
 need(Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=0,'invalid_revision');const id=randomId(),h=digest(d.content);
 const r=await atomic(db,[db.prepare("INSERT INTO policy_drafts SELECT ?,?,?,?,?,?,?,unixepoch() WHERE COALESCE((SELECT MAX(version) FROM policy_drafts WHERE kind=? AND region=?),0)=? AND "+s.sql+" RETURNING id,version,content_sha256").bind(id,d.kind,d.region,d.expected_revision+1,d.content,h,s.actor,d.kind,d.region,d.expected_revision,...s.args),audit(db,s,'policy.draft',id,'Unapproved policy draft created')]);
 need(r[0].results.length===1,'governance_stale');return {...r[0].results[0],status:'draft_only'};
}
export async function policyReviews(db,key,t,id,d=null){
 requireId(id);const s=await namedGovernanceScope(db,key,t,d===null?'policies.read':'policy_review.write');
 if(d===null){const [exists,items]=await allowedRead(db,s,[db.prepare("SELECT id FROM policy_drafts WHERE id=? AND "+s.sql).bind(id,...s.args),db.prepare("SELECT * FROM policy_reviews WHERE draft_id=? AND "+s.sql+" ORDER BY created_at,id").bind(id,...s.args)]);need(exists.length===1);return {items,activation_enabled:false};}
 need(['needs_changes','reviewed_not_approved'].includes(d.disposition)&&typeof d.content_sha256==='string'&&/^[a-f0-9]{64}$/.test(d.content_sha256),'invalid_review');
 const review=randomId();
 const r=await atomic(db,[
 db.prepare("INSERT INTO policy_reviews SELECT ?,p.id,?,?,unixepoch() FROM policy_drafts p WHERE p.id=? AND p.content_sha256=? AND p.actor<>? AND "+s.sql+" ON CONFLICT(draft_id,actor) DO NOTHING RETURNING id,disposition").bind(review,s.actor,d.disposition,id,d.content_sha256,s.actor,...s.args),
 audit(db,s,'policy.review',id,d.disposition),
 db.prepare("SELECT actor FROM policy_drafts WHERE id=? AND "+s.sql).bind(id,...s.args)
 ]);
 if(!r[0].results.length&&r[2].results[0]?.actor===s.actor)throw Error('self_review_forbidden');
 need(r[0].results.length===1,'governance_stale');return {...r[0].results[0],activation_enabled:false};
}
export async function incidentUpdates(db,key,t,id,d=null){
 requireId(id);const s=await namedGovernanceScope(db,key,t,d===null?'incidents.read':'incidents.write');
 if(d===null){const [incident,updates]=await allowedRead(db,s,[db.prepare("SELECT * FROM platform_incidents WHERE id=? AND "+s.sql).bind(id,...s.args),db.prepare("SELECT * FROM incident_updates WHERE incident_id=? AND "+s.sql+" ORDER BY revision").bind(id,...s.args)]);need(incident.length===1);return {incident:incident[0],updates};}
 need(['acknowledged','mitigation_recorded'].includes(d.kind)&&validRev(d.expected_revision),'invalid_update');
 const reason=label(d.reason),w=randomId(),rev=d.expected_revision+1;
 const r=await atomic(db,[
 db.prepare("INSERT INTO incident_updates SELECT ?,id,?,?,?,unixepoch() FROM platform_incidents i WHERE i.id=? AND i.revision=? AND i.state='open' AND "+s.sql+" AND (?=EXISTS(SELECT 1 FROM incident_updates x WHERE x.incident_id=i.id AND x.kind='acknowledged')) RETURNING id").bind(w,s.actor,d.kind,rev,id,d.expected_revision,...s.args,+(d.kind==='mitigation_recorded')),
 db.prepare("UPDATE platform_incidents SET revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND EXISTS(SELECT 1 FROM incident_updates WHERE id=? AND incident_id=? AND revision=?) RETURNING id,revision,state").bind(id,d.expected_revision,w,id,rev),
 audit(db,s,'incident.'+d.kind,id,reason)
 ]);need(r[1].results.length===1,'governance_stale');return {...r[1].results[0],kind:d.kind};
}
export async function auditPage(db,key,t,cursor){
 need(Number.isSafeInteger(cursor)&&cursor>=0,'invalid_cursor');
 const s=await namedGovernanceScope(db,key,t,'audit.read'),[rows]=await allowedRead(db,s,[db.prepare("SELECT * FROM platform_events WHERE seq>? AND "+s.sql+" ORDER BY seq LIMIT 101").bind(cursor,...s.args)]);
 const items=rows.slice(0,100);return {items,after:cursor,next_cursor:items.at(-1)?.seq??cursor,has_more:rows.length>100,sha256:digest(canonical(items)),scope:'local_page_checksum_not_external_attestation'};
}
