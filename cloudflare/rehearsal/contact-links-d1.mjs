// NEW-TDC-R04: merchant WhatsApp contact + business location + private delivery location + link generation.
// Free click-to-chat (wa.me) and Google Maps URL scheme only: no API keys, no paid services, no message delivery claims.
// Links carry only a normalized number, fixed-template text built from sanitized published names/short references and
// coordinates the actor is allowed to see. Never a token, secret, tracking key, email or customer data in a URL for a third party
// other than the customer's own number/destination that the authenticated merchant chose to open.
import {createHash} from 'node:crypto';
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const need=(ok,code)=>{if(!ok)throw Error(code);};
const OWNER=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'");
const BAD=/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/gu;

/** International format only; never guesses a country. Accepts spaces, dashes, dots, parentheses and a leading 00. */
export function normalizeWhatsApp(raw){
  need(typeof raw==='string'&&raw.length<=32,'invalid_contact');
  let s=raw.trim().replace(/[\s().-]/g,'');
  if(s.startsWith('00'))s='+'+s.slice(2);
  need(/^\+[1-9]\d{7,14}$/.test(s),'invalid_contact');
  return s;
}
// The shared strict JSON decoder accepts safe integers only, so coordinates travel as integer micro-degrees (1e-6 degree).
const e6=(v,max)=>{need(Number.isSafeInteger(v)&&Math.abs(v)<=max*1e6,'invalid_location');return v;};
const fmt=n=>(n/1e6).toFixed(6);
const text=(v,n)=>[...String(v??'').replace(BAD,' ').replace(/\s+/g,' ').trim()].slice(0,n).join('');
const q=encodeURIComponent;
export const waLink=(e164,message)=>'https://wa.me/'+e164.slice(1)+'?text='+q(message);
const dest=(lat,lon,addr)=>lat!=null?fmt(lat)+','+fmt(lon):q(text(addr,200));
export const placeLink=(lat,lon,addr)=>'https://www.google.com/maps/search/?api=1&query='+dest(lat,lon,addr);
export const directionsLink=(lat,lon,addr)=>'https://www.google.com/maps/dir/?api=1&destination='+dest(lat,lon,addr);
const ref=id=>String(id).slice(0,8);
const PUBLIC={
  general:b=>`Hello ${b}, I found your business on Tentaship Commerce and have a question.`,
  availability:(b,i)=>`Hello ${b}, is ${i} still available? I found it on Tentaship Commerce.`,
  information:(b,i)=>`Hello ${b}, I would like more information about ${i}. I found it on Tentaship Commerce.`,
  offer:(b,i)=>`Hello ${b}, I would like to request an offer for ${i}. I found it on Tentaship Commerce.`
};
const GUEST={
  order_reference:(b,r)=>`Hello ${b}, I am following up on my order request ${r} on Tentaship Commerce.`,
  collection:(b,r)=>`Hello ${b}, I would like to arrange collection for my order request ${r}.`,
  delivery:(b,r)=>`Hello ${b}, I would like to coordinate delivery for my order request ${r}.`
};
const MERCHANT={
  order_reference:(b,r,n)=>`Hello ${n}, this is ${b} about your order request ${r} on Tentaship Commerce.`,
  collection:(b,r,n)=>`Hello ${n}, this is ${b}. Your order request ${r} can be arranged for collection. Please tell us a suitable time.`,
  delivery:(b,r,n)=>`Hello ${n}, this is ${b}. We are coordinating delivery for your order request ${r}.`
};

// ---- merchant configuration (owner writes; owner/manager read) ----
const view=r=>r?{revision:r.revision,whatsapp:r.whatsapp_e164,show_whatsapp:!!r.show_whatsapp,address:r.address_text,latitude_e6:r.latitude_e6,longitude_e6:r.longitude_e6,show_location:!!r.show_location}:{revision:0,whatsapp:null,show_whatsapp:false,address:null,latitude_e6:null,longitude_e6:null,show_location:false};
export async function getContact(db,token,business){
  requireId(business);const h=await hashToken(token);
  const r=await atomic(db,[db.prepare("SELECT 1 x FROM pcom_profiles p WHERE p.business_id=? AND EXISTS("+AUTH+")").bind(business,business,h),db.prepare("SELECT * FROM business_contacts WHERE business_id=?").bind(business)]);
  need(r[0].results.length===1,'not_found');return view(r[1].results[0]);
}
export async function putContact(db,token,business,d){
  requireId(business);const h=await hashToken(token);
  need(Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=0,'invalid_contact');
  need(typeof d.show_whatsapp==='boolean'&&typeof d.show_location==='boolean','invalid_contact');
  const wa=d.whatsapp===null||d.whatsapp===''?null:normalizeWhatsApp(d.whatsapp);
  const addr=d.address===null||d.address===''?null:text(d.address,200);need(d.address===null||d.address===''||(typeof d.address==='string'&&addr&&addr===d.address.trim().replace(/\s+/g,' ')),'invalid_contact');
  need((d.latitude_e6===null)===(d.longitude_e6===null),'invalid_location');
  const lat=d.latitude_e6===null?null:e6(d.latitude_e6,90),lon=d.longitude_e6===null?null:e6(d.longitude_e6,180);
  need(!d.show_whatsapp||wa,'invalid_contact');need(!d.show_location||addr||lat!==null,'invalid_location');
  need(await db.prepare("SELECT 1 x FROM pcom_profiles p WHERE p.business_id=? AND EXISTS("+OWNER+")").bind(business,business,h).first(),'not_found');
  const a=randomId(),w="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)";
  const r=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,p.business_id,a.user_id,'pcom.contact.configure',p.business_id,unixepoch() FROM pcom_profiles p JOIN ("+OWNER+") a LEFT JOIN business_contacts c ON c.business_id=p.business_id WHERE p.business_id=? AND COALESCE(c.revision,0)=?").bind(a,business,h,business,d.expected_revision),
    db.prepare("INSERT INTO business_contacts SELECT ?,?,?,?,?,?,?,?,unixepoch() WHERE "+w+" ON CONFLICT(business_id) DO UPDATE SET revision=excluded.revision,whatsapp_e164=excluded.whatsapp_e164,show_whatsapp=excluded.show_whatsapp,address_text=excluded.address_text,latitude_e6=excluded.latitude_e6,longitude_e6=excluded.longitude_e6,show_location=excluded.show_location,updated_at=excluded.updated_at").bind(business,d.expected_revision+1,wa,+d.show_whatsapp,addr,lat,lon,+d.show_location,a,business,business)
  ]);
  need(r[0].meta.changes===1,'contact_stale');
  return getContact(db,token,business);
}

// ---- public projection for the storefront page (owner-chosen visibility only) ----
export async function publicContact(db,catalogue){
  const r=await db.prepare("SELECT k.show_whatsapp,k.show_location,k.address_text,k.latitude_e6,k.longitude_e6,d.map_link FROM catalogues c JOIN business_contacts k ON k.business_id=c.business_id LEFT JOIN business_profile_details d ON d.business_id=c.business_id WHERE c.id=? AND c.status='published' AND "+GUARD).bind(catalogue).first();
  if(!r)return {whatsapp:false,location:null};
  const loc=r.show_location&&(r.address_text||r.latitude_e6!=null)?{address:r.address_text??'',directions_url:directionsLink(r.latitude_e6,r.longitude_e6,r.address_text),place_url:r.map_link||placeLink(r.latitude_e6,r.longitude_e6,r.address_text)}:null;
  return {whatsapp:!!r.show_whatsapp,location:loc};
}

// ---- customer -> business link for published content ----
export async function publicLinks(db,catalogue,d,ip){
  requireId(catalogue);need(Object.hasOwn(PUBLIC,d.topic),'invalid_contact_topic');
  need(d.topic==='general'?d.item_id===undefined:typeof d.item_id==='string'&&/^[a-f0-9]{32}$/.test(d.item_id),'invalid_contact_topic');
  await limitRequests(db,'contact-links:'+trustedOrigin(ip),60);
  const r=await db.prepare("SELECT b.name,k.whatsapp_e164,v.snapshot FROM catalogues c JOIN businesses b ON b.id=c.business_id JOIN business_contacts k ON k.business_id=c.business_id AND k.show_whatsapp=1 JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.id=? AND c.status='published' AND "+GUARD).bind(catalogue).first();
  need(r&&r.whatsapp_e164,'contact_unavailable');
  let item='';
  if(d.topic!=='general'){const e=JSON.parse(r.snapshot).entries.find(x=>x.id===d.item_id);need(e,'contact_unavailable');item=text(e.name,80);}
  return {topic:d.topic,url:waLink(r.whatsapp_e164,PUBLIC[d.topic](text(r.name,80),item)),destination:'WhatsApp'};
}

// ---- customer (order tracking key) ----
const secretOk=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export async function guestOrderLinks(db,order,secret,d,ip){
  requireId(order);need(secretOk(secret),'not_found');need(Object.hasOwn(GUEST,d.topic),'invalid_contact_topic');
  await limitRequests(db,'order-contact:'+trustedOrigin(ip),60);
  const r=await db.prepare("SELECT o.id,b.name,x.mode,k.whatsapp_e164 FROM commerce_orders o JOIN businesses b ON b.id=o.business_id LEFT JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id LEFT JOIN business_contacts k ON k.business_id=o.business_id AND k.show_whatsapp=1 WHERE o.id=? AND o.request_hash=? AND "+GUARD).bind(order,sha(secret)).first();
  need(r,'not_found');need(r.whatsapp_e164,'contact_unavailable');
  need(d.topic==='order_reference'||d.topic===r.mode,'invalid_contact_topic');
  return {topic:d.topic,url:waLink(r.whatsapp_e164,GUEST[d.topic](text(r.name,80),ref(r.id))),destination:'WhatsApp'};
}
export async function shareDeliveryLocation(db,order,secret,d,ip){
  requireId(order);need(secretOk(secret),'not_found');
  need(d.consent===true,'consent_required');
  const lat=e6(d.latitude_e6,90),lon=e6(d.longitude_e6,180),acc=d.accuracy_m??null;
  need(acc===null||(Number.isSafeInteger(acc)&&acc>=0&&acc<=100000),'invalid_location');
  await limitRequests(db,'delivery-location:'+trustedOrigin(ip),20);
  const h=sha(secret);
  const r=await atomic(db,[
    db.prepare("INSERT INTO order_delivery_locations SELECT o.business_id,o.id,?,?,?,unixepoch() FROM commerce_orders o JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id AND x.mode='delivery' WHERE o.id=? AND o.request_hash=? AND o.state NOT IN ('rejected','cancelled','fulfilled','completed') AND "+GUARD+" ON CONFLICT DO NOTHING").bind(lat,lon,acc,order,h),
    db.prepare("SELECT l.latitude_e6,l.longitude_e6 FROM order_delivery_locations l JOIN commerce_orders o ON o.business_id=l.business_id AND o.id=l.order_id WHERE o.id=? AND o.request_hash=?").bind(order,h)
  ]);
  const s=r[1].results[0];need(s,'not_found');
  need(s.latitude_e6===lat&&s.longitude_e6===lon,'delivery_location_conflict');
  return {shared:true,created:r[0].meta.changes===1};
}
export async function guestDeliveryLocationStatus(db,order,secret){
  requireId(order);need(secretOk(secret),'not_found');
  const r=await db.prepare("SELECT x.mode,(SELECT 1 FROM order_delivery_locations l WHERE l.business_id=o.business_id AND l.order_id=o.id) shared FROM commerce_orders o JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id WHERE o.id=? AND o.request_hash=? AND "+GUARD).bind(order,sha(secret)).first();
  need(r,'not_found');return {mode:r.mode,shared:r.mode==='delivery'&&!!r.shared};
}

// ---- merchant (owner/manager): audited because it reveals the customer's phone and delivery destination ----
export async function merchantOrderLinks(db,token,business,order){
  requireId(business);requireId(order);const h=await hashToken(token),a=randomId();
  const r=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,o.business_id,u.user_id,'order.contact_links.open',o.id,unixepoch() FROM commerce_orders o JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id JOIN ("+AUTH+") u WHERE o.business_id=? AND o.id=?").bind(a,business,h,business,order),
    db.prepare("SELECT b.name,o.id,x.customer_name,x.customer_phone,x.mode,x.delivery_destination,l.latitude_e6,l.longitude_e6,l.accuracy_m FROM commerce_orders o JOIN businesses b ON b.id=o.business_id JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id LEFT JOIN order_delivery_locations l ON l.business_id=o.business_id AND l.order_id=o.id WHERE o.business_id=? AND o.id=? AND EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)").bind(business,order,a,business,order)
  ]);
  const x=r[1].results[0];need(x,'not_found');
  const biz=text(x.name,80),name=text(x.customer_name,40)||'there',rf=ref(x.id);
  let phone=null;try{phone=normalizeWhatsApp(x.customer_phone);}catch{}
  const topics=['order_reference',x.mode];
  const customer=phone?{whatsapp:Object.fromEntries(topics.map(t=>[t,waLink(phone,MERCHANT[t](biz,rf,name))])),destination:'WhatsApp'}:null;
  let navigation=null;
  if(x.mode==='delivery'){
    const shared=x.latitude_e6!=null;
    navigation={source:shared?'shared_location':'typed_address',accuracy_m:x.accuracy_m??null,url:directionsLink(shared?x.latitude_e6:null,shared?x.longitude_e6:null,x.delivery_destination),destination:'Google Maps'};
  }
  return {customer,navigation};
}
