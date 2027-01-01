// TCDC-CUSTOMER-ORDER-R02K: one notification pipeline for order updates (in-app stays the tracking page; email, SMS and push are adapters).
//   order state change --(trigger, same transaction, migration 0051)--> notification_outbox --(dispatchDue)--> channel adapter --> notification_receipts
// Properties: consent and a confirmed one-time code before any destination is used; de-duplication by dedupe_key; at most 5 attempts with bounded
// back-off; append-only receipts; closed message templates that never carry the tracking key, prices, addresses or item names; no marketing.
// PROVIDER GATE: the runtime default is the DISABLED adapter for every channel. Only `syntheticAdapter` (in-memory, local tests) can "deliver".
// A real Resend, SMS or web-push adapter is NOT included or activated; it needs separate Owner authorization, provider selection and cost approval.
import {createHash,randomBytes} from 'node:crypto';
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {limitRequests} from './identity-d1.mjs';
const need=(ok,code)=>{if(!ok)throw Error(code);};
const sha=s=>createHash('sha256').update(s).digest('hex');
const tracking=t=>{if(typeof t!=='string'||!/^[a-f0-9]{64}$/.test(t))throw Error('not_found');return sha(t);};
export const CHANNELS=Object.freeze(['email','sms','push']);
export const MAX_ATTEMPTS=5;
const CODE_TTL=600,CLAIM=300;
export const backoff=n=>Math.min(3600,60*2**n);          // 60 s, 2 min, 4 min, 8 min, 16 min
const EMAIL=/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,}$/;
const PUSH_HOSTS=[/^fcm\.googleapis\.com$/,/^updates\.push\.services\.mozilla\.com$/,/^updates-autopush\.(stage\.)?mozaws\.net$/,/^([a-z0-9-]+\.)?push\.apple\.com$/,/^[a-z0-9-]+\.notify\.windows\.com$/];
// Web-push endpoints are restricted to known push-service hosts, so a stored endpoint can never make the Worker call an arbitrary URL.
export function pushEndpointAllowed(u){try{const x=new URL(u);return x.protocol==='https:'&&!x.username&&!x.password&&(x.port===''||x.port==='443')&&PUSH_HOSTS.some(r=>r.test(x.hostname))&&u.length<=1200;}catch{return false;}}
const destination=(channel,v)=>{
  need(typeof v==='string','invalid_destination');const s=v.trim();
  if(channel==='email'){need(s.length<=254&&EMAIL.test(s),'invalid_destination');return s.toLowerCase();}
  if(channel==='sms'){need(/^\+[1-9]\d{7,14}$/.test(s),'invalid_destination');return s;}
  need(s.length<=1200&&/^https:\/\/[a-z0-9.-]+(:\d+)?\/[\x21-\x7e]*$/i.test(s)&&pushEndpointAllowed(s),'invalid_destination');return s;   // web-push endpoint
};
const mask=(channel,d)=>channel==='email'?d.replace(/^(.).*(@.*)$/,'$1***$2'):channel==='sms'?d.slice(0,3)+'******'+d.slice(-2):'this device';
// ---- adapters ---------------------------------------------------------------------------------------------------------------------------------------------
export const disabledAdapter=channel=>({channel,mode:'disabled',name:'disabled',async send(){return {outcome:'channel_disabled'};}});
export function syntheticAdapter(channel,sink=[],{fail=null}={}){
  return {channel,mode:'synthetic',name:'synthetic',async send(m){if(fail==='transient')return {outcome:'transient_failure'};if(fail==='permanent')return {outcome:'permanent_failure'};sink.push({channel,to:m.to,subject:m.subject??null,text:m.text,kind:m.kind});return {outcome:'accepted'};}};
}
export const disabledNotifier=()=>Object.fromEntries(CHANNELS.map(c=>[c,disabledAdapter(c)]));
const adapterFor=(n,channel)=>{const a=n?.[channel];need(a&&a.channel===channel&&typeof a.send==='function','channel_unavailable');return a;};
// ---- templates (closed set; nothing customer-specific beyond the business name) ------------------------------------------------------------------------
const LINE={accepted:'has accepted your order.',in_progress:'is preparing your order.',ready:'says your order is ready.',fulfilled:'has marked your order as completed.',rejected:'could not accept your order.',cancelled:'has cancelled your order.'};
export function render(event,business,ref){
  need(Object.hasOwn(LINE,event),'invalid_event');const name=String(business||'The business').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,80);
  return {subject:'Order update',text:name+' '+LINE[event]+'\nOrder reference: '+ref+'\nOpen My orders on the device where you ordered to see the details. Tentaship will never ask for your password or payment by message.'};
}
const ref=id=>id.slice(-6).toUpperCase();
// ---- guest-side operations ----------------------------------------------------------------------------------------------------------------------------
async function ownOrder(db,secret,order){
  requireId(order);const h=tracking(secret);
  const o=await db.prepare("SELECT o.id,o.business_id FROM commerce_orders o WHERE o.id=? AND o.request_hash=? AND "+GUARD).bind(order,h).first();
  need(o,'not_found');return o;
}
export async function listSubscriptions(db,secret,order,notifier=null){
  const o=await ownOrder(db,secret,order);
  const r=await db.prepare("SELECT channel,destination,verified_at,revoked_at FROM order_notification_subscriptions WHERE order_id=? AND business_id=? ORDER BY channel").bind(order,o.business_id).all();
  const by=Object.fromEntries(r.results.map(x=>[x.channel,x]));
  return {channels:CHANNELS.map(c=>{const x=by[c];return {channel:c,available:!!notifier&&notifier[c]?.mode!=='disabled'&&!!notifier[c],status:!x?'off':x.revoked_at?'off':x.verified_at?'on':'needs_code',destination:x&&!x.revoked_at?mask(c,x.destination):null};})};
}
export async function subscribe(db,secret,order,d,notifier){
  const o=await ownOrder(db,secret,order);
  need(CHANNELS.includes(d.channel),'invalid_channel');need(d.consent===true,'consent_required');
  const adapter=adapterFor(notifier,d.channel);need(adapter.mode!=='disabled','channel_unavailable');
  const dest=destination(d.channel,d.destination);
  await limitRequests(db,'notify-subscribe:'+order,6);
  const code=String(randomBytes(4).readUInt32BE(0)%1000000).padStart(6,'0'),id=randomId(),ts=Math.floor(Date.now()/1000);
  await atomic(db,[db.prepare("INSERT INTO order_notification_subscriptions(id,business_id,order_id,channel,destination,code_hash,code_expires_at,code_attempts,consent_at,verified_at,revoked_at,created_at) SELECT ?,?,?,?,?,?,?,0,?,NULL,NULL,? WHERE "+GUARD+
    " ON CONFLICT(order_id,channel) DO UPDATE SET destination=excluded.destination,code_hash=excluded.code_hash,code_expires_at=excluded.code_expires_at,code_attempts=0,consent_at=excluded.consent_at,verified_at=CASE WHEN order_notification_subscriptions.destination=excluded.destination AND order_notification_subscriptions.revoked_at IS NULL THEN order_notification_subscriptions.verified_at ELSE NULL END,revoked_at=NULL")
    .bind(id,o.business_id,order,d.channel,dest,sha(code+':'+order+':'+d.channel),ts+CODE_TTL,ts,ts)]);
  // Push cannot carry a code (payload-less by design). The browser's own permission prompt and the subscription it created are the proof of possession.
  if(d.channel==='push'){await db.prepare("UPDATE order_notification_subscriptions SET verified_at=?,code_hash=NULL,code_expires_at=NULL WHERE order_id=? AND channel='push' AND revoked_at IS NULL").bind(ts,order).run();return {channel:'push',status:'on',destination:mask('push',dest)};}
  const res=await adapter.send({channel:d.channel,to:dest,kind:'verification',subject:'Tentaship confirmation code',text:'Your Tentaship confirmation code is '+code+'. It works for 10 minutes. If you did not ask for it, ignore this message.'});
  if(res.outcome!=='accepted'){await db.prepare("UPDATE order_notification_subscriptions SET code_hash=NULL WHERE order_id=? AND channel=?").bind(order,d.channel).run();throw Error('channel_unavailable');}
  return {channel:d.channel,status:'needs_code',destination:mask(d.channel,dest)};
}
export async function verify(db,secret,order,d){
  const o=await ownOrder(db,secret,order);need(CHANNELS.includes(d.channel)&&typeof d.code==='string'&&/^\d{6}$/.test(d.code),'invalid_code');
  const ts=Math.floor(Date.now()/1000);
  // The attempt counter is incremented first in the same batch and the confirming UPDATE requires it to stay below ten, so a parallel guesser gets at most nine guesses per code.
  const r=await atomic(db,[
    db.prepare("UPDATE order_notification_subscriptions SET code_attempts=code_attempts+1 WHERE order_id=? AND business_id=? AND channel=? AND verified_at IS NULL AND revoked_at IS NULL AND code_hash IS NOT NULL AND code_attempts<10 AND code_expires_at>=?").bind(order,o.business_id,d.channel,ts),
    db.prepare("UPDATE order_notification_subscriptions SET verified_at=?,code_hash=NULL WHERE order_id=? AND business_id=? AND channel=? AND verified_at IS NULL AND revoked_at IS NULL AND code_hash=? AND code_expires_at>=? AND code_attempts<10 AND "+GUARD).bind(ts,order,o.business_id,d.channel,sha(d.code+':'+order+':'+d.channel),ts)
  ]);
  need(r[1].meta.changes===1,'invalid_code');return {channel:d.channel,status:'on'};
}
export async function revoke(db,secret,order,d){
  const o=await ownOrder(db,secret,order);need(CHANNELS.includes(d.channel),'invalid_channel');const ts=Math.floor(Date.now()/1000);
  await atomic(db,[db.prepare("UPDATE order_notification_subscriptions SET revoked_at=?,code_hash=NULL WHERE order_id=? AND business_id=? AND channel=? AND revoked_at IS NULL").bind(ts,order,o.business_id,d.channel)]);
  return {channel:d.channel,status:'off'};
}
// ---- dispatcher -----------------------------------------------------------------------------------------------------------------------------------------
// Claims each due row before sending (so two dispatchers never send the same row), re-checks consent at send time and records one receipt per attempt.
// Never retries an accepted message; never throws for a provider outcome. Returns aggregate counts only.
export async function dispatchDue(db,notifier,{limit=20,now=()=>Math.floor(Date.now()/1000)}={}){
  need(Number.isInteger(limit)&&limit>=1&&limit<=100,'invalid_limit');
  const t0=now(),due=await db.prepare("SELECT x.id,x.channel,x.event,x.order_id,x.attempts,s.destination,s.verified_at,s.revoked_at,b.name business FROM notification_outbox x JOIN order_notification_subscriptions s ON s.id=x.subscription_id JOIN businesses b ON b.id=x.business_id WHERE x.status='pending' AND x.next_attempt_at<=? ORDER BY x.next_attempt_at,x.id LIMIT ?").bind(t0,limit).all();
  const out={claimed:0,sent:0,retried:0,dead:0,suppressed:0};
  for(const x of due.results){
    const claim=await db.prepare("UPDATE notification_outbox SET next_attempt_at=?,updated_at=? WHERE id=? AND status='pending' AND next_attempt_at<=?").bind(t0+CLAIM,t0,x.id,t0).run();
    if(claim.meta.changes!==1)continue;out.claimed++;
    const attempt=x.attempts+1,rec=(adapter,outcome)=>db.prepare("INSERT INTO notification_receipts(outbox_id,attempt,adapter,outcome,created_at) VALUES (?,?,?,?,?)").bind(x.id,attempt,adapter,outcome,t0);
    if(!x.verified_at||x.revoked_at){await atomic(db,[rec('disabled','unsubscribed'),db.prepare("UPDATE notification_outbox SET status='suppressed',updated_at=? WHERE id=?").bind(t0,x.id)]);out.suppressed++;continue;}
    const adapter=notifier?.[x.channel];
    if(!adapter||adapter.mode==='disabled'){await atomic(db,[rec('disabled','channel_disabled'),db.prepare("UPDATE notification_outbox SET status='suppressed',updated_at=? WHERE id=?").bind(t0,x.id)]);out.suppressed++;continue;}
    const m=render(x.event,x.business,ref(x.order_id));let res;
    try{res=await adapter.send({channel:x.channel,to:x.destination,id:x.id,kind:'order_'+x.event,subject:m.subject,text:m.text});}catch{res={outcome:'transient_failure'};}
    const name=['synthetic','resend','provider'].includes(adapter.name)?adapter.name:'provider';
    if(res.outcome==='accepted'){await atomic(db,[rec(name,'accepted'),db.prepare("UPDATE notification_outbox SET status='sent',attempts=?,updated_at=? WHERE id=?").bind(attempt,t0,x.id)]);out.sent++;}
    else if(res.outcome==='transient_failure'&&attempt<MAX_ATTEMPTS){await atomic(db,[rec(name,'transient_failure'),db.prepare("UPDATE notification_outbox SET attempts=?,next_attempt_at=?,updated_at=? WHERE id=?").bind(attempt,t0+backoff(attempt),t0,x.id)]);out.retried++;}
    else{await atomic(db,[rec(name,res.outcome==='transient_failure'?'transient_failure':'permanent_failure'),db.prepare("UPDATE notification_outbox SET status='dead',attempts=?,updated_at=? WHERE id=?").bind(attempt,t0,x.id)]);out.dead++;}
  }
  return out;
}
// Aggregate, tenant-scoped outcome counts for the merchant (no destinations, no payloads).
export async function outboxSummary(db,business){
  const r=await db.prepare("SELECT status,COUNT(*) n FROM notification_outbox WHERE business_id=? GROUP BY status").bind(business).all();return Object.fromEntries(r.results.map(x=>[x.status,x.n]));
}
export async function merchantNotificationSummary(db,token,business){
  requireId(business);const h=await hashToken(token);need(await db.prepare(AUTH).bind(business,h).first(),'not_found');
  return {counts:await outboxSummary(db,business),note:'Counts only. Destinations and message bodies are never shown to the business.'};
}
