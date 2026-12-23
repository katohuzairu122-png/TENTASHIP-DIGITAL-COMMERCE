// Negotiated base-product quote requests, explicit conversion consent and
// order creation. No checkout/variant/production contract bypass.
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {requestGate} from './booking-capacity-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
import {createHash} from 'node:crypto';
const sha=v=>createHash('sha256').update(v).digest('hex');
const digits={USD:2,EUR:2,GBP:2,KWD:3,UGX:0,AED:2,SAR:2,QAR:2,JPY:0,INR:2,BDT:2,KES:2};
const int=(n,l,h)=>Number.isSafeInteger(n)&&n>=l&&n<=h;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys;
function need(ok,code){if(!ok)throw Error(code);}
function dump(v){if(Array.isArray(v))return '['+v.map(dump).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>dump(k)+':'+dump(v[k])).join(',')+'}';return JSON.stringify(v).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));}
function tracking(s){need(typeof s==='string'&&/^[a-f0-9]{64}$/.test(s),'invalid_request_token');return sha(s);}
const capability=b=>"NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id="+b+" AND p.requests=0)";
const qty=(b,k,doc)=>"NOT EXISTS(SELECT 1 FROM json_each("+doc+",'$.lines') l JOIN industry_quantity_rules q ON q.business_id="+b+" AND q.catalogue_id="+k+" AND q.entry_id=json_extract(l.value,'$.entry_id') WHERE json_extract(l.value,'$.quantity')<q.minimum OR json_extract(l.value,'$.quantity')%q.multiple<>0)";
const mode=(b,k)=>"EXISTS(SELECT 1 FROM request_modes m WHERE m.business_id="+b+" AND m.catalogue_id="+k+" AND m.kind='quote' AND m.enabled=1)";
async function replay(db,key,fp){const row=await db.prepare("SELECT id,state,revision,payload_hash FROM commercial_requests WHERE request_hash=? AND "+GUARD).bind(key).first();if(!row)return null;need(row.payload_hash===fp,'idempotency_conflict');return {id:row.id,state:row.state,revision:row.revision,created:false};}
export async function submitQuoteRequest(db,catalogue,d,ip){
  requireId(catalogue);
  const single=exact(d?.details,'entry_id,quantity,requirements,variant_sku');
  const inputOriginal=d;
  if(single){const {requirements,...line}=d.details;d={...d,details:{requirements,lines:[line]}};}
  need(exact(d,'branch_id,details,kind,request_token,version')&&d.kind==='quote'&&int(d.version,1,1e9)&&exact(d.details,'lines,requirements')&&Array.isArray(d.details.lines)&&d.details.lines.length>=1&&d.details.lines.length<=20&&typeof d.details.requirements==='string'&&d.details.requirements.trim()&&[...d.details.requirements.trim()].length<=1000&&!/[\x00-\x1f\x7f\ud800-\udfff]/u.test(d.details.requirements),'invalid_quote');
  requireId(d.branch_id);const seen=new Set();
  for(const l of d.details.lines){need(exact(l,'entry_id,quantity,variant_sku')&&l.variant_sku===null&&int(l.quantity,1,100),'unsupported_quote_line');requireId(l.entry_id);need(!seen.has(l.entry_id),'duplicate_line');seen.add(l.entry_id);}
  const key=tracking(d.request_token),{request_token,...input}=inputOriginal,fp=sha(dump(['store',catalogue,input]));
  await limitRequests(db,'commercial-request:'+trustedOrigin(ip),30);
  const old=await replay(db,key,fp);if(old)return old;
  const pub=await db.prepare("SELECT c.business_id,c.public_version,v.snapshot FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.id=? AND c.status='published' AND "+GUARD).bind(catalogue).first();
  need(pub&&pub.public_version===d.version,'publication_changed');
  const snapshot=JSON.parse(pub.snapshot);
  const payload={requirements:d.details.requirements.trim(),lines:d.details.lines.map(l=>{const e=snapshot.entries.find(e=>e.id===l.entry_id);need(e?.kind==='product'&&!e.details?.variants?.length&&!e.details?.production,'unsupported_quote_line');return {...l,name:e.name,kind:e.kind,options:{}};})};
  const doc=dump(single?{...payload.lines[0],requirements:payload.requirements}:payload),id=randomId();
  await atomic(db,[
    db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at) SELECT ?,c.business_id,c.id,br.id,'quote','store',c.id,c.public_version,?,?,?,'submitted',unixepoch(),unixepoch() FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version JOIN branches br ON br.business_id=c.business_id AND br.id=? WHERE c.id=? AND c.business_id=? AND c.status='published' AND c.public_version=? AND v.snapshot=? AND "+GUARD+" AND "+requestGate('c.business_id')+" AND "+capability('c.business_id')+" AND "+mode('c.business_id','c.id')+" AND "+qty('c.business_id','c.id','?')+" AND (SELECT COUNT(*) FROM commercial_requests r WHERE r.business_id=c.business_id AND r.state='submitted')<500 ON CONFLICT(request_hash) DO NOTHING").bind(id,key,fp,doc,d.branch_id,catalogue,pub.business_id,d.version,pub.snapshot,doc),
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,id,NULL,'submitted','{}',created_at FROM commercial_requests WHERE id=? AND business_id=?").bind(id,pub.business_id)
  ]);
  const r=await replay(db,key,fp);need(r,'quote_unavailable');return {...r,created:r.id===id};
}
const orderGate=b=>"EXISTS(SELECT 1 FROM platform_controls p WHERE p.id=1 AND p.orders_paused=0) AND NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id="+b+" AND p.orders=0)";
export const contextFor=checkout=>"r.kind='quote' AND r.state='accepted' AND r.destination_kind='store' AND r.destination_id=r.catalogue_id AND json_extract(r.offer,'$.expires_at')>unixepoch() AND EXISTS(SELECT 1 FROM catalogues c WHERE c.business_id=r.business_id AND c.id=r.catalogue_id AND c.status='published' AND c.public_version=r.publication_version) AND "+(checkout?"":"NOT ")+"EXISTS(SELECT 1 FROM pcom_storefronts s WHERE s.business_id=r.business_id AND s.catalogue_id=r.catalogue_id) AND EXISTS(SELECT 1 FROM order_settings s WHERE s.business_id=r.business_id AND s.catalogue_id=r.catalogue_id AND s.enabled=1) AND "+requestGate('r.business_id')+" AND "+orderGate('r.business_id')+" AND "+capability('r.business_id')+" AND "+mode('r.business_id','r.catalogue_id');
const context=contextFor(false);
export async function estimate(db,request,secretHash,expected,checkout=false){
  const r=await db.prepare("SELECT r.*,v.snapshot FROM commercial_requests r JOIN catalogue_versions v ON v.business_id=r.business_id AND v.catalogue_id=r.catalogue_id AND v.version=r.publication_version WHERE r.id=? AND r.request_hash=? AND r.revision=? AND "+contextFor(checkout)+" AND "+GUARD).bind(request,secretHash,expected).first();
  need(r,'quote_conversion_unavailable');
  const p=JSON.parse(r.payload),offer=JSON.parse(r.offer),s=JSON.parse(r.snapshot),raw=p.lines??[p],amounts=offer.line_amounts_minor??[offer.amount_minor];
  need(raw.length>=1&&raw.length<=20&&amounts.length===raw.length&&Object.hasOwn(digits,offer.currency)&&int(offer.amount_minor,1,1e12)&&amounts.every(n=>int(n,0,1e12))&&amounts.reduce((a,n)=>a+n,0)===offer.amount_minor,'invalid_offer');
  const seen=new Set();
  const lines=raw.map((l,i)=>{const e=s.entries.find(e=>e.id===l.entry_id);need(e?.kind==='product'&&!e.details?.variants?.length&&!e.details?.production&&(l.variant_sku??null)===null&&int(l.quantity,1,100)&&!seen.has(l.entry_id),'unsupported_quote_line');seen.add(l.entry_id);const n=l.quantity,amount=amounts[i],extra=amount%n;return {entry_id:e.id,variant_sku:null,quantity:n,name:e.name,options:{},currency:offer.currency,unit_amount_minor:Math.floor(amount/n),subtotal_minor:amount,...(extra?{unit_price_remainder_minor:extra,unit_price_allocation:'first_units_plus_one_minor'}:{})};});
  return {r,doc:dump({version:r.publication_version,lines,totals:[{currency:offer.currency,amount_minor:offer.amount_minor,minor_unit_digits:digits[offer.currency]}],status:'estimate_only',order_created:false,stock_reserved:false,tax_and_fulfilment_included:false,quotation:{request_id:r.id,accepted_offer:offer,requirements:p.requirements,pricing_basis:'accepted_negotiated_offer'}}),offer};
}
export async function authorizeQuoteConversion(db,request,secret,expected,amount,currency){
  requireId(request);need(int(expected,1,1e9),'invalid_revision');
  const key=tracking(secret),{r,doc,offer}=await estimate(db,request,key,expected);
  need(amount===offer.amount_minor&&currency===offer.currency,'price_changed');
  const marker=JSON.stringify({conversion_authorized:true,total:JSON.parse(doc).totals[0]});
  const res=await atomic(db,[
    db.prepare("INSERT INTO reservation_conversions SELECT r.business_id,r.id,r.revision,?,NULL,unixepoch() FROM commercial_requests r WHERE r.id=? AND r.request_hash=? AND r.revision=? AND r.payload=? AND r.offer=? AND "+context+" AND "+GUARD+" AND "+qty('r.business_id','r.catalogue_id','?')+" ON CONFLICT(request_id) DO NOTHING").bind(doc,request,key,expected,r.payload,r.offer,doc),
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,id,NULL,state,?,unixepoch() FROM commercial_requests WHERE id=? AND changes()=1").bind(marker,request),
    db.prepare("SELECT request_revision,estimate,order_id FROM reservation_conversions WHERE request_id=? AND business_id=?").bind(request,r.business_id)
  ]);
  const a=res[2].results[0];need(a&&a.request_revision===expected&&a.estimate===doc,'consent_stale');return {status:a.order_id?'converted':'authorized',order_id:a.order_id,estimate:JSON.parse(doc)};
}
export async function convertAuthorizedQuote(db,token,business,request,expected){
  requireId(business);requireId(request);need(int(expected,1,1e9),'invalid_revision');
  const hash=await hashToken(token),audit=randomId(),order=randomId(),fp=sha('quote-conversion:'+request);
  const witness="EXISTS(SELECT 1 FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=?)";
  const r=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,r.business_id,m.user_id,'quotation.convert',r.id,unixepoch() FROM commercial_requests r JOIN reservation_conversions a ON a.business_id=r.business_id AND a.request_id=r.id JOIN ("+AUTH+") m WHERE r.business_id=? AND r.id=? AND r.revision=? AND a.request_revision=r.revision AND a.order_id IS NULL AND "+context+" AND "+qty('r.business_id','r.catalogue_id','a.estimate')+" AND NOT EXISTS(SELECT 1 FROM commerce_orders o WHERE o.request_hash=r.request_hash) AND (SELECT COUNT(*) FROM commerce_orders o WHERE o.business_id=r.business_id AND o.state='submitted')<500").bind(audit,business,hash,business,request,expected),
    db.prepare("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) SELECT ?,r.business_id,r.catalogue_id,r.branch_id,r.destination_kind,r.destination_id,r.publication_version,r.request_hash,?,a.estimate,'','submitted',unixepoch(),unixepoch() FROM commercial_requests r JOIN reservation_conversions a ON a.business_id=r.business_id AND a.request_id=r.id WHERE r.business_id=? AND r.id=? AND "+witness).bind(order,fp,business,request,audit,business,request),
    db.prepare("INSERT INTO commerce_order_events(business_id,order_id,actor_id,state,created_at) SELECT business_id,id,NULL,'submitted',created_at FROM commerce_orders WHERE business_id=? AND id=?").bind(business,order),
    db.prepare("UPDATE reservation_conversions SET order_id=? WHERE business_id=? AND request_id=? AND order_id IS NULL AND "+witness).bind(order,business,request,audit,business,request),
    db.prepare("UPDATE commercial_requests SET state='completed',revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND revision=? AND "+witness).bind(business,request,expected,audit,business,request),
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,target_id,actor_id,'completed','{}',created_at FROM identity_audit WHERE id=? AND business_id=? AND target_id=?").bind(audit,business,request),
    db.prepare("SELECT o.id,o.state,o.revision FROM reservation_conversions a JOIN commerce_orders o ON o.business_id=a.business_id AND o.id=a.order_id WHERE a.business_id=? AND a.request_id=? AND EXISTS("+AUTH+")").bind(business,request,business,hash)
  ]);
  need(r[6].results.length===1,'quote_conversion_unavailable');return {...r[6].results[0],created:r[6].results[0].id===order};
}

/** Preserve immutable consent; revision advancement fences any pending conversion. */
export async function revokeConversionConsent(db,request,secret,expected){
  requireId(request);need(int(expected,1,1e9),'invalid_revision');
  const key=tracking(secret);
  const r=await atomic(db,[
    db.prepare("UPDATE commercial_requests SET revision=revision+1,updated_at=unixepoch() WHERE id=? AND request_hash=? AND revision=? AND ((kind='quote' AND state='accepted') OR (kind='product' AND state='confirmed')) AND "+GUARD+" AND EXISTS(SELECT 1 FROM reservation_conversions c WHERE c.business_id=commercial_requests.business_id AND c.request_id=commercial_requests.id AND c.request_revision=commercial_requests.revision AND c.order_id IS NULL) RETURNING revision").bind(request,key,expected),
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,id,NULL,state,json_object('conversion_consent_revoked',json('true'),'consent_revision',?),updated_at FROM commercial_requests WHERE id=? AND changes()=1").bind(expected,request)
  ]);
  need(r[0].results.length===1,'consent_not_revocable');return {status:'revoked',request_revision:r[0].results[0].revision,hold_released:false};
}

export async function previewQuoteConversion(db,id,secret){
 requireId(id);const h=tracking(secret),row=await db.prepare("SELECT r.revision,r.state,r.kind,c.request_revision,c.order_id,c.estimate FROM commercial_requests r LEFT JOIN reservation_conversions c ON c.business_id=r.business_id AND c.request_id=r.id WHERE r.id=? AND r.request_hash=? AND "+GUARD).bind(id,h).first();need(row,'not_found');
 need(row.kind==='quote','quote_conversion_unavailable');
 if(row.order_id)return {status:'converted',order_id:row.order_id,estimate:JSON.parse(row.estimate)};
 if(row.request_revision!==null&&row.request_revision!==row.revision)return {status:'revoked',request_revision:row.revision,hold_released:false};
 const {doc,offer}=await estimate(db,id,h,row.revision);
 return {status:row.request_revision===null?'preview':'authorized',request_revision:row.revision,estimate:JSON.parse(doc),hold_expires_at:null,offer_expires_at:offer.expires_at};
}
