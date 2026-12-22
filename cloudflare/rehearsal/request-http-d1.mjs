import {reservationConsent,convertReservation,conversionKind} from './reservation-conversion-d1.mjs';
import {previewQuoteConversion} from './quote-conversion-d1.mjs';
// Existing store quotation and generic booking command routes. Unsupported
// service, mobile and stock-reservation transitions stay explicitly excluded.
import {createHash} from 'node:crypto';
import {AUTH,GUARD,atomic,hashToken,requireId} from './commercial-d1.mjs';
import {ATTENDANCE_STATUS} from './booking-attendance-d1.mjs';
import {need} from './onboarding-d1.mjs';
import {
  recordBookingAttendance,
  getBookingAttendance
} from './booking-attendance-d1.mjs';

import {offerQuote} from './quote-offer-d1.mjs';
import {acceptQuote,advanceRequest,counterQuote} from './commerce-lifecycle-d1.mjs';
import {confirmWeightedBooking,proposeBookingReschedule,approveBookingReschedule} from './booking-capacity-d1.mjs';
import {submitQuoteRequest,authorizeQuoteConversion,convertAuthorizedQuote} from './quote-conversion-d1.mjs';
import {submitBookingOrReservation,confirmProductReservation,cancelProductReservation} from './booking-submission-d1.mjs';
import {submitServiceBooking,confirmServiceBooking} from './service-booking-d1.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
function guestHash(t){need(typeof t==='string'&&/^[a-f0-9]{64}$/.test(t));return sha(t);}
function safe(r){
 const {payload,offer,history,conversion_revision,conversion_order,hold_state,hold_expires_at,attendance_status,...v}=r;
 const booking=['appointment','table','room'].includes(v.kind);
 return {...v,...(booking?{attendance:{status:attendance_status}}:{}),payload:JSON.parse(payload),offer:offer?JSON.parse(offer):null,payment_taken:false,...(hold_state?{hold:{state:hold_state,expires_at:hold_expires_at}}:{}),history:JSON.parse(history).map(e=>{const {replacement_key_hash,d1_command,...details}=e.details;return {...e,details};}),...(conversion_revision===null?{}:{conversion:{status:conversion_order?'converted':conversion_revision===v.revision?'authorized':'revoked',order_id:conversion_order}})};
}
const fields="r.id,r.catalogue_id,r.branch_id,r.kind,r.state,r.revision,r.created_at,r.updated_at,r.resource_id,r.starts_at,r.ends_at,r.payload,r.offer,(SELECT json_group_array(json_object('state',e.state,'details',json(e.details),'created_at',e.created_at)) FROM (SELECT state,details,created_at FROM commercial_request_events WHERE business_id=r.business_id AND request_id=r.id ORDER BY seq) e) history,c.request_revision conversion_revision,c.order_id conversion_order,(SELECT CASE WHEN z.state='held' AND z.expires_at<=unixepoch() THEN 'expired' ELSE z.state END FROM inventory_reservations z WHERE z.business_id=r.business_id AND z.id=r.hold_id) hold_state,(SELECT z.expires_at FROM inventory_reservations z WHERE z.business_id=r.business_id AND z.id=r.hold_id) hold_expires_at,"+ATTENDANCE_STATUS+" attendance_status";
const from=" FROM commercial_requests r LEFT JOIN reservation_conversions c ON c.business_id=r.business_id AND c.request_id=r.id LEFT JOIN booking_attendance_outcomes o ON o.business_id=r.business_id AND o.request_id=r.id ";
export async function requestView(db,t,b,id=null){
 if(id)requireId(id);
 let scope,args;
 if(b!==null){requireId(b);scope="r.business_id=? "+(id?"AND r.id=? ":"")+"AND EXISTS("+AUTH+")";args=[b,...(id?[id]:[]),b,await hashToken(t)];}
 else{requireId(id);scope="r.id=? AND r.request_hash=? AND "+GUARD;args=[id,guestHash(t)];}
 const statements=[db.prepare("SELECT "+fields+from+"WHERE "+scope+" ORDER BY r.created_at DESC,r.id DESC LIMIT 100").bind(...args)];
 if(b!==null)statements.push(db.prepare(AUTH).bind(b,args.at(-1)));
 const r=await atomic(db,statements);if(b!==null)need(r[1].results.length===1);const rows=r[0].results.map(safe);
 // Guests receive a three-value disclosure only. Reason, actor and time are merchant-only.
 if(b===null)for(const row of rows)if(row.attendance)row.attendance={status:['attended','no_show'].includes(row.attendance.status)?row.attendance.status:'not_recorded'};
 if(id){
  need(rows.length===1);
  const row=rows[0];

  if(b!==null&&['appointment','table','room'].includes(row.kind)){
   const a=await getBookingAttendance(db,t,b,id);
   row.attendance={status:a.status,eligible:a.eligible,outcome:a.outcome??null,reason:a.reason??null,recorded_at:a.recorded_at??null,recorded_by_role:a.recorded_by_role??null,permanent:a.outcome!=null};
  }

  return row;
 }return {items:rows};
}
export async function submitRequestHttp(db,k,d,ip){
 // Classify appointments using authoritative D1 resource configuration.
 // Client fields cannot select a less restrictive booking engine.
 let nativeService=false;
 if(d.kind==='appointment'){
  requireId(k);
  requireId(d.branch_id);
  need(d.details&&typeof d.details==='object'&&!Array.isArray(d.details),'invalid_request');
  requireId(d.details.resource_id);
  const classification=await db.prepare(
   "SELECT EXISTS(SELECT 1 FROM pcom_service_rules s WHERE s.business_id=r.business_id AND s.resource_id=r.id) AS native_service FROM booking_resources r JOIN catalogues c ON c.business_id=r.business_id AND c.id=r.catalogue_id WHERE c.id=? AND r.branch_id=? AND r.id=? AND r.kind='appointment' AND "+GUARD
  ).bind(k,d.branch_id,d.details.resource_id).first();
  need(classification,'request_unavailable_or_stale');
  nativeService=classification.native_service===1;
  if(nativeService){
   need(Object.hasOwn(d.details,'service_rule_revision'),'invalid_request');
  }else{
   need(!Object.hasOwn(d.details,'service_rule_revision'),'invalid_request');
  }
 }
 const r=d.kind==='quote'
  ?await submitQuoteRequest(db,k,d,ip)
  :nativeService
   ?await submitServiceBooking(db,k,d,ip)
   :await submitBookingOrReservation(db,k,d,ip);
 return {...await requestView(db,d.request_token,null,r.id),created:r.created};
}
function exact(d,keys){need(Object.keys(d).sort().join(',')===keys,'invalid_request');}
export async function merchantRequestAction(db,t,b,id,d){
 if(d.action==='record_attendance'){
  const {action,...attendance}=d;
  return recordBookingAttendance(db,t,b,id,attendance);
 }
 const current=await requestView(db,t,b,id);
 const nativeService=current.kind==='appointment'&&
  Object.hasOwn(current.payload,'service_rule_revision');

 if(nativeService&&d.action==='confirm'){
  exact(d,'action,expected_revision');
  await confirmServiceBooking(db,t,b,id,d.expected_revision);
  return requestView(db,t,b,id);
 }

 if(nativeService){
  need(d.action==='reject','unsupported_request_transition');
 }
 if(current.kind==='product'&&d.action==='confirm'){exact(d,'action,expected_revision,ttl_seconds');await confirmProductReservation(db,t,b,id,d.expected_revision,d.ttl_seconds);}
 else if(current.kind==='product'&&d.action==='cancel'){exact(d,'action,expected_revision');await cancelProductReservation(db,t,b,id,d.expected_revision);}
 else if(d.action==='offer'){exact(d,'action,expected_revision,offer');await offerQuote(db,t,b,id,d.expected_revision,d.offer);}
 else{
  exact(d,'action,expected_revision');
  if(d.action==='confirm')await confirmWeightedBooking(db,t,b,id,d.expected_revision);
  else if(d.action==='approve_reschedule'){
   const result=await approveBookingReschedule(db,t,b,id,d.expected_revision);return requestView(db,t,b,result.id);
  }else{
   need(d.action==='reject'||(['cancel','complete'].includes(d.action)&&['appointment','table','room'].includes(current.kind)),'unsupported_request_transition');
   // Advanced service allocations require their own lifecycle. Never release
   // capacity through a generic command for those records.
   if(d.action!=='reject')need(!await db.prepare("SELECT 1 FROM pcom_service_allocations WHERE business_id=? AND request_id=?").bind(b,id).first(),'unsupported_request_transition');
   await advanceRequest(db,t,b,id,d.action,d.expected_revision);
  }
 }
 return requestView(db,t,b,id);
}
export async function guestRequestAction(db,t,id,d){
 if(d.action==='counter'){
  exact(d,'action,amount_minor,currency,expected_revision,terms');
  await counterQuote(db,id,t,d);
  return requestView(db,t,null,id);
 }

 if(d.action==='accept'){exact(d,'action,expected_revision');await acceptQuote(db,id,t,d.expected_revision);}
 else if(d.action==='propose_reschedule'){
  exact(d,'action,ends_at,expected_revision,replacement_token,starts_at');
  const current=await requestView(db,t,null,id);
  need(!(current.kind==='appointment'&&Object.hasOwn(current.payload,'service_rule_revision')),'unsupported_request_transition');
  await proposeBookingReschedule(db,id,t,d.expected_revision,d.starts_at,d.ends_at,d.replacement_token);
 }
 else if(d.action==='cancel'){
  exact(d,'action,expected_revision');need(Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=1,'invalid_revision');
  const r=await atomic(db,[db.prepare("UPDATE commercial_requests SET state='cancelled',revision=revision+1,updated_at=unixepoch() WHERE id=? AND request_hash=? AND revision=? AND state IN ('submitted','offered') AND "+GUARD+" RETURNING id").bind(id,guestHash(t),d.expected_revision),db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,id,NULL,state,'{}',updated_at FROM commercial_requests WHERE id=? AND changes()=1").bind(id)]);
  need(r[0].results.length===1,'request_unavailable_or_stale');
 }else throw Error('unsupported_request_transition');
 return requestView(db,t,null,id);
}
export async function authorizeRequestHttp(db,t,id,d){exact(d,'amount_minor,currency,expected_revision');return (await conversionKind(db,id,t))==='product'?reservationConsent(db,id,t,d):authorizeQuoteConversion(db,id,t,d.expected_revision,d.amount_minor,d.currency);}
export async function convertRequestHttp(db,t,b,id,d){exact(d,'expected_revision');return (await conversionKind(db,id,t,b))==='product'?convertReservation(db,t,b,id,d.expected_revision):convertAuthorizedQuote(db,t,b,id,d.expected_revision);}

export async function requestAlerts(db,t,id){
 await requestView(db,t,null,id);
 // Recheck the same bearer and subject in the read statement.
 const rows=await db.prepare("SELECT a.id,a.kind,a.subject_id,a.state,a.created_at,a.due_at FROM pcom_alerts a JOIN commercial_requests r ON r.business_id=a.business_id AND r.id=a.subject_id WHERE r.id=? AND r.request_hash=? AND a.kind='request' AND a.due_at<=unixepoch() AND "+GUARD+" ORDER BY a.due_at DESC,a.id DESC LIMIT 100").bind(id,guestHash(t)).all();
 return {items:rows.results,external_delivery:false};
}

export async function previewRequestHttp(db,t,id){return (await conversionKind(db,id,t))==='product'?reservationConsent(db,id,t):previewQuoteConversion(db,id,t);}

export async function merchantAttendanceView(db,t,b,id){
 return getBookingAttendance(db,t,b,id);
}
