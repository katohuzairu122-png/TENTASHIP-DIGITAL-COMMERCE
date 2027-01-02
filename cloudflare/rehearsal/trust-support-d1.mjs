// TCDC-MVP-FINAL-01/02/03/04: business trust (verification, hours, reports), customer cases, digital receipts, announcements and
// the administrator overview. Reuses existing authorization: merchant sessions (AUTH), named-MFA institutional scopes, guest
// tracking credentials. No payments, no external delivery, no personal data in reports or cases, no new identity system.
import {createHash,randomBytes} from 'node:crypto';
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
import {namedGovernanceScope} from './institutional-mfa-d1.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const need=(ok,code)=>{if(!ok)throw Error(code);};
const OWNER=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'");
const BAD=/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/gu;
const text=(v,max,code,{empty=false}={})=>{need(typeof v==='string'||(empty&&(v===undefined||v===null)),code);const s=[...String(v??'').replace(BAD,' ').replace(/\s+/g,' ').trim()].slice(0,max+1);need(s.length<=max&&(empty||s.length>0),code);return s.join('');};
const rev=(v,min=1)=>Number.isSafeInteger(v)&&v>=min&&v<=1e9;
const key64=k=>{need(typeof k==='string'&&/^[a-f0-9]{64}$/.test(k),'not_found');return sha(k);};
export const CASE_NOTICE='Tentaship records the case and its outcome. It does not guarantee a refund or compensation; any arrangement is between you and the business.';
const PUBLISHED="EXISTS(SELECT 1 FROM catalogues c WHERE c.business_id=? AND c.status='published' AND c.public_version IS NOT NULL)";

// ---------------------------------------------------------------- opening hours (owner writes, public reads)
const DAYS=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const HHMM=/^([01]\d|2[0-3]):[0-5]\d$/;
function cleanHours(d){
  need(d&&Array.isArray(d.days)&&d.days.length===7,'invalid_hours');
  const days=d.days.map(x=>{
    need(x&&Number.isInteger(x.day)&&x.day>=0&&x.day<=6&&typeof x.closed==='boolean','invalid_hours');
    if(x.closed)return {day:x.day,closed:true};
    need(typeof x.open==='string'&&typeof x.close==='string'&&HHMM.test(x.open)&&HHMM.test(x.close)&&x.open<x.close,'invalid_hours');
    return {day:x.day,closed:false,open:x.open,close:x.close};
  }).sort((a,b)=>a.day-b.day);
  need(days.every((x,i)=>x.day===i),'invalid_hours');
  return days;
}
export async function getHours(db,token,business){
  requireId(business);const h=await hashToken(token);
  const r=await atomic(db,[db.prepare("SELECT 1 ok FROM pcom_profiles p WHERE p.business_id=? AND EXISTS("+AUTH+")").bind(business,business,h),db.prepare("SELECT revision,hours FROM business_hours WHERE business_id=?").bind(business),db.prepare("SELECT status FROM business_verification WHERE business_id=?").bind(business)]);
  need(r[0].results.length===1,'not_found');
  const x=r[1].results[0];
  return {revision:x?.revision??0,days:x?JSON.parse(x.hours).days:null,verified:r[2].results[0]?.status==='verified',note:'Opening hours are shown to customers for information. They do not stop orders or requests.'};
}
export async function putHours(db,token,business,d){
  requireId(business);need(d&&Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=0,'invalid_hours');
  const days=cleanHours(d),h=await hashToken(token),doc=JSON.stringify({days}),audit=randomId();
  const own="EXISTS("+OWNER+")";
  const r=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,?,m.user_id,'business.hours.update',?,unixepoch() FROM ("+OWNER+") m WHERE EXISTS(SELECT 1 FROM pcom_profiles WHERE business_id=?) AND ((?>=1 AND EXISTS(SELECT 1 FROM business_hours WHERE business_id=? AND revision=?)) OR (?=0 AND NOT EXISTS(SELECT 1 FROM business_hours WHERE business_id=?)))").bind(audit,business,business,business,h,business,d.expected_revision,business,d.expected_revision,d.expected_revision,business),
    db.prepare("UPDATE business_hours SET hours=?,revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND revision=? AND ?>=1 AND EXISTS(SELECT 1 FROM identity_audit WHERE id=?) RETURNING revision").bind(doc,business,d.expected_revision,d.expected_revision,audit),
    db.prepare("INSERT INTO business_hours SELECT ?,1,?,unixepoch() WHERE ?=0 AND NOT EXISTS(SELECT 1 FROM business_hours WHERE business_id=?) AND EXISTS(SELECT 1 FROM identity_audit WHERE id=?) RETURNING revision").bind(business,doc,d.expected_revision,business,audit)
  ]);
  const row=r[1].results[0]??r[2].results[0];
  if(!row){need(await db.prepare("SELECT 1 ok WHERE EXISTS("+OWNER+")").bind(business,h).first(),'not_found');throw Error('hours_stale');}
  return {revision:row.revision,days};
}

// ---------------------------------------------------------------- public trust facts for the storefront renderer
export async function publicTrust(db,business){
  const r=await atomic(db,[db.prepare("SELECT status FROM business_verification WHERE business_id=?").bind(business),db.prepare("SELECT hours FROM business_hours WHERE business_id=?").bind(business)]);
  const hours=r[1].results[0]?JSON.parse(r[1].results[0].hours).days:null;
  return {verified:r[0].results[0]?.status==='verified',hours,day_names:DAYS};
}

// ---------------------------------------------------------------- public reports (no reporter identity stored)
const REPORT_REASONS=['fraud','misleading','prohibited','offensive','other'];
export async function submitReport(db,d,ip){
  need(d&&REPORT_REASONS.includes(d.reason)&&typeof d.business_id==='string'&&/^[a-f0-9]{32}$/.test(d.business_id)&&(d.entry_id===undefined||d.entry_id===null||(typeof d.entry_id==='string'&&/^[a-f0-9]{32}$/.test(d.entry_id))),'invalid_report');
  const detail=text(d.detail,500,'invalid_report',{empty:true}),entry=d.entry_id??null,id=randomId();
  await limitRequests(db,'report:'+trustedOrigin(ip),10);
  const target=entry?'product':'business';
  const r=await atomic(db,[db.prepare("INSERT INTO trust_reports SELECT ?,?,?,?,?,?,'open',1,unixepoch(),NULL,NULL WHERE "+GUARD+" AND "+PUBLISHED+" AND (?='business' OR EXISTS(SELECT 1 FROM catalogue_entries e WHERE e.business_id=? AND e.id=?)) RETURNING id").bind(id,d.business_id,entry,target,d.reason,detail,d.business_id,target,d.business_id,entry)]);
  need(r[0].results.length===1,'report_unavailable');
  return {id,status:'received',message:'Thank you. Tentaship administrators will review this report.'};
}
export async function listReports(db,key,token){
  const s=await namedGovernanceScope(db,key,token,'businesses.read');
  const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare("SELECT t.id,t.business_id,b.name business_name,t.entry_id,t.target,t.reason,t.detail,t.status,t.revision,t.created_at,t.decided_at,t.decision_reason FROM trust_reports t JOIN businesses b ON b.id=t.business_id WHERE "+s.sql+" ORDER BY (t.status='open') DESC,t.created_at DESC,t.id LIMIT 100").bind(...s.args)]);
  need(r[0].results.length===1,'platform_forbidden');
  return {open:r[1].results.filter(x=>x.status==='open').length,items:r[1].results};
}
export async function decideReport(db,key,token,id,d){
  requireId(id);need(d&&['actioned','dismissed'].includes(d.decision)&&rev(d.expected_revision),'invalid_report');
  const s=await namedGovernanceScope(db,key,token,'pcom.write'),reason=text(d.reason,200,'invalid_report');
  const r=await atomic(db,[
    db.prepare("UPDATE trust_reports SET status=?,revision=revision+1,decided_at=unixepoch(),decision_reason=? WHERE id=? AND revision=? AND status='open' AND "+s.sql+" RETURNING id,business_id,status,revision").bind(d.decision,reason,id,d.expected_revision,...s.args),
    db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,?,?,?,unixepoch() WHERE changes()=1").bind(s.actor,'report.'+d.decision,id,reason)]);
  need(r[0].results.length===1,'report_stale');return r[0].results[0];
}

// ---------------------------------------------------------------- verification badge (administrator only; independent of publication)
export async function setVerification(db,key,token,business,d){
  requireId(business);need(d&&['verified','revoked'].includes(d.status)&&Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=0,'invalid_verification');
  const s=await namedGovernanceScope(db,key,token,'pcom.write'),reason=text(d.reason,200,'invalid_verification');
  const pre="(("+"?>=1 AND EXISTS(SELECT 1 FROM business_verification WHERE business_id=? AND revision=?)) OR (?=0 AND NOT EXISTS(SELECT 1 FROM business_verification WHERE business_id=?))) AND EXISTS(SELECT 1 FROM pcom_profiles WHERE business_id=?) AND "+s.sql;
  const pa=[d.expected_revision,business,d.expected_revision,d.expected_revision,business,business,...s.args];
  // History and audit are written first, under the same precondition the state change uses, inside one atomic batch.
  const r=await atomic(db,[
    db.prepare("INSERT INTO business_verification_events SELECT NULL,?,?,?,?,unixepoch() WHERE "+pre).bind(business,d.status,reason,s.actor,...pa),
    db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,?,?,?,unixepoch() WHERE "+pre).bind(s.actor,'verification.'+d.status,business,reason,...pa),
    db.prepare("UPDATE business_verification SET status=?,reason=?,revision=revision+1,decided_at=unixepoch() WHERE business_id=? AND revision=? AND ?>=1 AND EXISTS(SELECT 1 FROM pcom_profiles WHERE business_id=?) AND "+s.sql+" RETURNING status,revision").bind(d.status,reason,business,d.expected_revision,d.expected_revision,business,...s.args),
    db.prepare("INSERT INTO business_verification SELECT ?,?,1,?,unixepoch() WHERE ?=0 AND NOT EXISTS(SELECT 1 FROM business_verification WHERE business_id=?) AND EXISTS(SELECT 1 FROM pcom_profiles WHERE business_id=?) AND "+s.sql+" RETURNING status,revision").bind(business,d.status,reason,d.expected_revision,business,business,...s.args)
  ]);
  const row=r[2].results[0]??r[3].results[0];need(row,'verification_stale');
  return {business_id:business,status:row.status,revision:row.revision,publication_effect:'none'};
}

// ---------------------------------------------------------------- customer cases
const CASE_REASONS=['missing_items','incorrect_items','not_received','service_not_provided','quality','other'];
const OPEN_STATES=['open','merchant_responded','escalated'];
const caseView=(c,events)=>({id:c.id,reference:'TCDC-D-'+c.id.slice(0,8).toUpperCase(),kind:c.kind,reason:c.reason,status:c.status,revision:c.revision,created_at:c.created_at,updated_at:c.updated_at,events:events.map(e=>({actor:e.actor,action:e.action,body:e.body,created_at:e.created_at})),notice:CASE_NOTICE,next:c.status==='open'?'Waiting for the business to respond.':c.status==='merchant_responded'?'The business has replied. If you are not satisfied you can ask an administrator to review.':c.status==='escalated'?'An administrator will review this case.':c.status==='resolved'?'An administrator recorded the outcome.':'This case is closed.'});
export async function openDispute(db,d,ip){
  need(d&&['order','booking'].includes(d.kind)&&CASE_REASONS.includes(d.reason)&&typeof d.subject_id==='string'&&/^[a-f0-9]{32}$/.test(d.subject_id),'invalid_dispute');
  const detail=text(d.detail,1000,'invalid_dispute'),secret=key64(d.tracking_key);
  await limitRequests(db,'dispute:'+trustedOrigin(ip),10);
  const caseKey=randomBytes(32).toString('hex'),id=randomId(),keyHash=sha(caseKey);
  const subject=d.kind==='order'?"SELECT id,business_id FROM commerce_orders WHERE id=? AND request_hash=?":"SELECT id,business_id FROM commercial_requests WHERE id=? AND request_hash=? AND kind IN ('appointment','table','room')";
  const found=await db.prepare(subject+" AND "+GUARD).bind(d.subject_id,secret).first();need(found,'not_found');
  const had=await db.prepare("SELECT 1 x FROM disputes WHERE business_id=? AND kind=? AND subject_id=?").bind(found.business_id,d.kind,d.subject_id).first();need(!had,'dispute_exists');
  const r=await atomic(db,[
    db.prepare("INSERT INTO disputes SELECT ?,s.business_id,?,s.id,?,?,'open',1,unixepoch(),unixepoch() FROM ("+subject+") s WHERE "+GUARD+" RETURNING id").bind(id,d.kind,d.reason,keyHash,d.subject_id,secret),
    db.prepare("INSERT INTO dispute_events(dispute_id,actor,action,body,created_at) SELECT ?,'customer','opened',?,unixepoch() WHERE EXISTS(SELECT 1 FROM disputes WHERE id=? AND key_hash=?)").bind(id,detail,id,keyHash)]);
  need(r[0].results.length===1,'not_found');
  return {id,case_key:caseKey,status:'open',notice:CASE_NOTICE,key_notice:'Keep this case key. It is shown only once and is needed to follow this case.'};
}
async function loadCase(db,id,keyHash){
  const r=await atomic(db,[db.prepare("SELECT * FROM disputes WHERE id=? AND key_hash=? AND "+GUARD).bind(id,keyHash),db.prepare("SELECT e.actor,e.action,e.body,e.created_at FROM dispute_events e JOIN disputes d ON d.id=e.dispute_id WHERE d.id=? AND d.key_hash=? ORDER BY e.seq LIMIT 200").bind(id,keyHash)]);
  need(r[0].results.length===1,'not_found');return caseView(r[0].results[0],r[1].results);
}
export async function guestDispute(db,caseKey,id){requireId(id);return loadCase(db,id,key64(caseKey));}
export async function guestDisputeAct(db,caseKey,id,d,ip){
  requireId(id);need(d&&['message','escalate','close'].includes(d.action)&&rev(d.expected_revision),'invalid_dispute');
  const kh=key64(caseKey);await limitRequests(db,'dispute-act:'+trustedOrigin(ip),30);
  const body=d.action==='message'?text(d.body,1000,'invalid_dispute'):text(d.body,1000,'invalid_dispute',{empty:true});
  const to=d.action==='escalate'?'escalated':d.action==='close'?'closed':null,from=d.action==='escalate'?['open','merchant_responded']:OPEN_STATES;
  const act=d.action==='escalate'?'escalated':d.action==='close'?'closed':'message';
  const r=await atomic(db,[
    db.prepare("UPDATE disputes SET status=COALESCE(?,status),revision=revision+1,updated_at=unixepoch() WHERE id=? AND key_hash=? AND revision=? AND status IN ("+from.map(()=>'?').join(',')+") AND "+GUARD+" RETURNING id").bind(to,id,kh,d.expected_revision,...from),
    db.prepare("INSERT INTO dispute_events(dispute_id,actor,action,body,created_at) SELECT ?,'customer',?,?,unixepoch() WHERE changes()=1").bind(id,act,body)]);
  need(r[0].results.length===1,'dispute_stale');
  return loadCase(db,id,kh);
}
// merchant side (owner/manager of the tenant that owns the case)
export async function merchantDisputes(db,token,business,id=null){
  requireId(business);if(id)requireId(id);const h=await hashToken(token);
  const auth="EXISTS("+AUTH+")";
  if(!id){
    const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+auth).bind(business,h),db.prepare("SELECT id,kind,subject_id,reason,status,revision,created_at,updated_at FROM disputes WHERE business_id=? AND "+auth+" ORDER BY (status='open') DESC,updated_at DESC,id LIMIT 100").bind(business,business,h)]);
    need(r[0].results.length===1,'not_found');
    return {needs_response:r[1].results.filter(x=>x.status==='open').length,items:r[1].results,notice:CASE_NOTICE};
  }
  const r=await atomic(db,[db.prepare("SELECT * FROM disputes WHERE id=? AND business_id=? AND "+auth).bind(id,business,business,h),db.prepare("SELECT e.actor,e.action,e.body,e.created_at FROM dispute_events e JOIN disputes d ON d.id=e.dispute_id WHERE d.id=? AND d.business_id=? AND "+auth+" ORDER BY e.seq LIMIT 200").bind(id,business,business,h)]);
  need(r[0].results.length===1,'not_found');
  return {...caseView(r[0].results[0],r[1].results),subject_id:r[0].results[0].subject_id};
}
export async function respondDispute(db,token,business,id,d){
  requireId(business);requireId(id);need(d&&rev(d.expected_revision),'invalid_dispute');
  const body=text(d.body,1000,'invalid_dispute'),h=await hashToken(token),audit=randomId(),auth="EXISTS("+AUTH+")";
  const r=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,d.business_id,m.user_id,'dispute.respond',d.id,unixepoch() FROM disputes d JOIN ("+AUTH+") m WHERE d.id=? AND d.business_id=? AND d.revision=? AND d.status IN ('open','merchant_responded','escalated')").bind(audit,business,h,id,business,d.expected_revision),
    db.prepare("UPDATE disputes SET status=CASE WHEN status='open' THEN 'merchant_responded' ELSE status END,revision=revision+1,updated_at=unixepoch() WHERE id=? AND business_id=? AND revision=? AND status IN ('open','merchant_responded','escalated') AND EXISTS(SELECT 1 FROM identity_audit WHERE id=?) RETURNING id").bind(id,business,d.expected_revision,audit),
    db.prepare("INSERT INTO dispute_events(dispute_id,actor,action,body,created_at) SELECT ?,'merchant','merchant_response',?,unixepoch() WHERE changes()=1").bind(id,body)]);
  if(r[1].results.length!==1){need(await db.prepare("SELECT 1 ok WHERE EXISTS("+AUTH+") AND EXISTS(SELECT 1 FROM disputes WHERE id=? AND business_id=?)").bind(business,h,id,business).first(),'not_found');throw Error('dispute_stale');}
  return merchantDisputes(db,token,business,id);
}
// administrator side
export async function adminDisputes(db,key,token,id=null){
  const s=await namedGovernanceScope(db,key,token,'businesses.read');
  if(!id){
    const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare("SELECT d.id,d.business_id,b.name business_name,d.kind,d.reason,d.status,d.revision,d.created_at,d.updated_at FROM disputes d JOIN businesses b ON b.id=d.business_id WHERE "+s.sql+" ORDER BY (d.status='escalated') DESC,(d.status IN ('open','merchant_responded')) DESC,d.updated_at DESC,d.id LIMIT 100").bind(...s.args)]);
    need(r[0].results.length===1,'platform_forbidden');
    return {unresolved:r[1].results.filter(x=>OPEN_STATES.includes(x.status)).length,escalated:r[1].results.filter(x=>x.status==='escalated').length,items:r[1].results,notice:CASE_NOTICE};
  }
  requireId(id);
  const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare("SELECT d.*,b.name business_name FROM disputes d JOIN businesses b ON b.id=d.business_id WHERE d.id=? AND "+s.sql).bind(id,...s.args),db.prepare("SELECT e.actor,e.action,e.body,e.created_at FROM dispute_events e WHERE e.dispute_id=? AND "+s.sql+" ORDER BY e.seq LIMIT 200").bind(id,...s.args)]);
  need(r[0].results.length===1,'platform_forbidden');need(r[1].results.length===1,'not_found');
  return {...caseView(r[1].results[0],r[2].results),business_id:r[1].results[0].business_id,business_name:r[1].results[0].business_name,subject_id:r[1].results[0].subject_id};
}
export async function adminDisputeAct(db,key,token,id,d){
  requireId(id);need(d&&['resolve','note'].includes(d.action)&&rev(d.expected_revision),'invalid_dispute');
  const s=await namedGovernanceScope(db,key,token,'pcom.write'),body=text(d.body,1000,'invalid_dispute'),resolve=d.action==='resolve';
  const r=await atomic(db,[
    db.prepare("UPDATE disputes SET status=?,revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND status IN ('open','merchant_responded','escalated') AND "+s.sql+" RETURNING id,business_id").bind(resolve?'resolved':'escalated',id,d.expected_revision,...s.args),
    db.prepare("INSERT INTO dispute_events(dispute_id,actor,action,body,created_at) SELECT ?,'administrator',?,?,unixepoch() WHERE changes()=1").bind(id,resolve?'resolved':'message',body),
    db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,?,?,?,unixepoch() WHERE changes()=1").bind(s.actor,'dispute.'+d.action,id,body.slice(0,200))]);
  need(r[0].results.length===1,'dispute_stale');
  return adminDisputes(db,key,token,id);
}

// ---------------------------------------------------------------- announcements
const AUDIENCES=['all','businesses','customers'];
export async function listAnnouncements(db,key,token){
  const s=await namedGovernanceScope(db,key,token,'businesses.read');
  const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare("SELECT id,audience,title,body,status,revision,created_at,published_at,withdrawn_at FROM platform_announcements WHERE "+s.sql+" ORDER BY created_at DESC,id LIMIT 100").bind(...s.args)]);
  need(r[0].results.length===1,'platform_forbidden');return {items:r[1].results};
}
export async function createAnnouncement(db,key,token,d){
  need(d&&AUDIENCES.includes(d.audience),'invalid_announcement');
  const s=await namedGovernanceScope(db,key,token,'pcom.write'),title=text(d.title,100,'invalid_announcement'),body=text(d.body,1000,'invalid_announcement'),id=randomId();
  const r=await atomic(db,[
    db.prepare("INSERT INTO platform_announcements SELECT ?,?,?,?,'draft',1,unixepoch(),NULL,NULL WHERE "+s.sql+" RETURNING id,audience,title,body,status,revision").bind(id,d.audience,title,body,...s.args),
    db.prepare("INSERT INTO platform_announcement_events(announcement_id,action,actor,created_at) SELECT ?,'created',?,unixepoch() WHERE changes()=1").bind(id,s.actor)]);
  need(r[0].results.length===1,'platform_forbidden');return r[0].results[0];
}
export async function changeAnnouncement(db,key,token,id,d){
  requireId(id);need(d&&['publish','withdraw'].includes(d.action)&&rev(d.expected_revision),'invalid_announcement');
  const s=await namedGovernanceScope(db,key,token,'pcom.write'),publish=d.action==='publish';
  const r=await atomic(db,[
    db.prepare("UPDATE platform_announcements SET status=?,revision=revision+1,published_at=CASE WHEN ? THEN unixepoch() ELSE published_at END,withdrawn_at=CASE WHEN ? THEN NULL ELSE unixepoch() END WHERE id=? AND revision=? AND status IN ("+(publish?"'draft'":"'published'")+") AND "+s.sql+" RETURNING id,audience,title,status,revision").bind(publish?'published':'withdrawn',+publish,+publish,id,d.expected_revision,...s.args),
    db.prepare("INSERT INTO platform_announcement_events(announcement_id,action,actor,created_at) SELECT ?,?,?,unixepoch() WHERE changes()=1").bind(id,publish?'published':'withdrawn',s.actor),
    db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,?,?,?,unixepoch() WHERE changes()=1").bind(s.actor,'announcement.'+d.action,id,d.action)]);
  need(r[0].results.length===1,'announcement_stale');return r[0].results[0];
}
export async function publicAnnouncements(db){
  const r=await db.prepare("SELECT id,title,body,published_at FROM platform_announcements WHERE status='published' AND audience IN ('all','customers') AND "+GUARD+" ORDER BY published_at DESC,id LIMIT 5").all();
  return {items:r.results};
}
export async function merchantAnnouncements(db,token,business){
  requireId(business);const h=await hashToken(token);
  const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE EXISTS("+AUTH+")").bind(business,h),db.prepare("SELECT id,title,body,published_at FROM platform_announcements WHERE status='published' AND audience IN ('all','businesses') AND EXISTS("+AUTH+") ORDER BY published_at DESC,id LIMIT 5").bind(business,h)]);
  need(r[0].results.length===1,'not_found');return {items:r[1].results};
}

// ---------------------------------------------------------------- digital receipt (guest, tracking credential)
const STATE_LABEL={submitted:'Order submitted',accepted:'Merchant confirmed',in_progress:'Order in progress',ready:'Ready',fulfilled:'Transaction completed',rejected:'Order declined',cancelled:'Order cancelled'};
export async function orderReceipt(db,secret,order){
  requireId(order);const kh=key64(secret);
  const r=await atomic(db,[
    db.prepare("SELECT o.id,o.state,o.snapshot,o.created_at,o.updated_at,o.destination_kind,o.context_label,b.name business_name FROM commerce_orders o JOIN businesses b ON b.id=o.business_id WHERE o.id=? AND o.request_hash=? AND "+GUARD).bind(order,kh),
    db.prepare("SELECT f.event_kind,SUM(f.amount_minor) amount FROM order_finance_events f JOIN commerce_orders o ON o.business_id=f.business_id AND o.id=f.order_id WHERE o.id=? AND o.request_hash=? GROUP BY f.event_kind").bind(order,kh),
    db.prepare("SELECT x.mode,x.amount_minor,x.currency FROM pcom_checkout_orders x JOIN commerce_orders o ON o.business_id=x.business_id AND o.id=x.order_id WHERE o.id=? AND o.request_hash=?").bind(order,kh)]);
  need(r[0].results.length===1,'not_found');
  const o=r[0].results[0],est=JSON.parse(o.snapshot),t=est.totals?.[0],lines=(est.lines??[]).map(l=>({name:String(l.name??''),quantity:l.quantity,line_total_minor:l.subtotal_minor})),cur=t?.currency;
  const sums=Object.fromEntries(r[1].results.map(x=>[x.event_kind,x.amount])),received=sums.offline_receipt??0,refunded=sums.offline_refund??0;
  const co=r[2].results[0],subtotal=t?.amount_minor??0,fee=co?co.amount_minor-subtotal:0,total=co?co.amount_minor:subtotal;
  need(Number.isSafeInteger(total)&&total>=0&&fee>=0,'checkout_integrity_failure');
  return {reference:'TCDC-'+o.id.slice(0,8).toUpperCase(),business_name:o.business_name,status:o.state,status_label:STATE_LABEL[o.state]??o.state,completed:o.state==='fulfilled',
    ordered_at:o.created_at,updated_at:o.updated_at,currency:cur,lines,merchandise_subtotal_minor:subtotal,delivery_fee_minor:fee,total_minor:total,fulfilment_mode:co?.mode??null,table:o.destination_kind==='q'&&/^Table: /.test(o.context_label)?o.context_label.slice(7):null,
    payment:{status:received>0?'merchant_reported':'none_recorded',reported_received_minor:received,reported_refunded_minor:refunded,verification:'not_independently_verified',
      label:received>0?'Payment reported by the business':'No payment recorded yet'},
    notice:'This receipt records an order made through Tentaship. Payment is arranged directly with the business and is not verified by Tentaship.',minor_unit_digits:t?.minor_unit_digits??0};
}

// ---------------------------------------------------------------- administrator overview with measured evidence
export async function trustOverview(db,key,token){
  const s=await namedGovernanceScope(db,key,token,'businesses.read');
  const t0=Date.now();
  const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),
    db.prepare("SELECT (SELECT COUNT(*) FROM businesses) businesses,(SELECT COUNT(DISTINCT business_id) FROM catalogues WHERE status='published' AND public_version IS NOT NULL) published,(SELECT COUNT(*) FROM business_governance WHERE state='paused') suspended,(SELECT COUNT(*) FROM business_verification WHERE status='verified') verified,(SELECT COUNT(*) FROM publication_reviews WHERE status='pending') pending_reviews,(SELECT COUNT(*) FROM trust_reports WHERE status='open') open_reports,(SELECT COUNT(*) FROM disputes WHERE status IN ('open','merchant_responded','escalated')) unresolved_disputes,(SELECT COUNT(*) FROM disputes WHERE status='escalated') escalated_disputes,(SELECT COUNT(*) FROM platform_incidents WHERE state='open') open_incidents,(SELECT COUNT(*) FROM platform_announcements WHERE status='published') live_announcements WHERE "+s.sql).bind(...s.args),
    db.prepare("SELECT COUNT(*) tables,SUM(name IN ('business_verification','disputes','trust_reports','platform_announcements','business_hours')) trust_tables FROM sqlite_master WHERE type='table' AND "+s.sql).bind(...s.args),
    db.prepare("SELECT (SELECT COUNT(*) FROM system_metadata WHERE key='restore_quarantine') quarantine,(SELECT orders_paused FROM platform_controls WHERE id=1) orders_paused,(SELECT requests_paused FROM platform_controls WHERE id=1) requests_paused WHERE "+s.sql).bind(...s.args)]);
  const ms=Date.now()-t0;need(r[0].results.length===1,'platform_forbidden');
  const c=r[1].results[0],m=r[2].results[0],g=r[3].results[0];
  // Applied migrations are recorded in schema_migrations (staging) or d1_migrations (wrangler); absent in rehearsal databases, so this is measured, never assumed.
  const ledger=await db.prepare("SELECT COUNT(*) n,MAX(version) latest FROM schema_migrations").first().catch(()=>db.prepare("SELECT COUNT(*) n,MAX(name) latest FROM d1_migrations").first().catch(()=>null));
  const health=[
    {key:'runtime',label:'Application runtime',status:'responding',evidence:'This request was served by the Worker.'},
    {key:'database',label:'D1 database',status:'responding',evidence:'Read round trip of '+ms+' ms.',latency_ms:ms},
    {key:'schema',label:'Database schema',status:m.trust_tables===5?'current':'incomplete',evidence:m.tables+' tables; '+m.trust_tables+' of 5 trust and support tables present.'+(ledger?' Migration ledger: '+ledger.n+' receipts, latest '+ledger.latest+'.':' Migration ledger not readable here.')},
    {key:'restore_quarantine',label:'Restore quarantine',status:g.quarantine?'active':'clear',evidence:g.quarantine?'A restored copy is quarantined.':'No quarantine marker.'},
    {key:'transactions',label:'New orders and requests',status:g.orders_paused||g.requests_paused?'paused':'open',evidence:'Orders paused: '+(g.orders_paused?'yes':'no')+'. Requests paused: '+(g.requests_paused?'yes':'no')+'.'},
    {key:'media_storage',label:'R2 media storage',status:'not_measured',evidence:'Not probed by this view. Media storage is checked by the environment guard when requests start.'}];
  return {counts:c,health,customers:{accounts:null,note:'Customers browse and order as guests. There are no customer accounts to manage; use reports, cases and announcements.'},measured_at:Math.floor(Date.now()/1000)};
}
export async function adminBusinesses(db,key,token){
  const s=await namedGovernanceScope(db,key,token,'businesses.read');
  const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare("SELECT b.id,b.name,b.created_at,p.activity,p.publication,COALESCE(g.state,'normal') governance_state,COALESCE(v.status,'not_verified') verification,COALESCE(v.revision,0) verification_revision,EXISTS(SELECT 1 FROM catalogues c WHERE c.business_id=b.id AND c.status='published' AND c.public_version IS NOT NULL) live,(SELECT COUNT(*) FROM trust_reports t WHERE t.business_id=b.id AND t.status='open') open_reports,(SELECT COUNT(*) FROM disputes d WHERE d.business_id=b.id AND d.status IN ('open','merchant_responded','escalated')) open_cases FROM businesses b LEFT JOIN pcom_profiles p ON p.business_id=b.id LEFT JOIN business_governance g ON g.business_id=b.id LEFT JOIN business_verification v ON v.business_id=b.id WHERE "+s.sql+" ORDER BY b.created_at DESC,b.id LIMIT 100").bind(...s.args)]);
  need(r[0].results.length===1,'platform_forbidden');return {items:r[1].results.map(x=>({...x,live:!!x.live}))};
}
