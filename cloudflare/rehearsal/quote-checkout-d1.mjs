// NEW-TDC-R03: Worker-native accepted-quotation checkout for catalogues bound to a personal storefront.
// Mirrors the Python reference (`Transactions.quote_checkout`): the merchant already issued the accepted offer; the guest
// separately consents to the CURRENT checkout settings revision, cash method, currency and total (offer + delivery fee) and
// submits ONE ordinary submitted order atomically. No stock is allocated (merchant must still accept the order), no payment is
// taken, contact/address live only in the private checkout table, and the guest tracking key is the request key.
import {createHash} from 'node:crypto';
import {GUARD,atomic,randomId,requireId} from './commercial-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
import {estimate,contextFor} from './quote-conversion-d1.mjs';
import {guestOrder} from './order-http-d1.mjs';
import {checkoutView} from './checkout-finance-http-d1.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const int=(n,l,h)=>Number.isSafeInteger(n)&&n>=l&&n<=h;
const need=(ok,code)=>{if(!ok)throw Error(code);};
const keys=d=>d&&typeof d==='object'&&!Array.isArray(d)?Object.keys(d).sort().join(','):'';
const canon=v=>Array.isArray(v)?'['+v.map(canon).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>canon(k)+':'+canon(v[k])).join(',')+'}':JSON.stringify(v);
const clean=(v,n,empty=false)=>{need(typeof v==='string'&&[...v].length<=n&&(empty||v.trim())&&!/[\x00-\x1f\x7f\ud800-\udfff]/u.test(v),'invalid_customer_details');return v.trim();};
const SHAPE='consent,customer_name,customer_phone,delivery_destination,expected_revision,mode';
const CONSENT='accepted,amount_minor,currency,payment_method,settings_revision';

/** Current checkout terms (settings revision, fee, zone) for a mode; never trusts caller totals. */
async function terms(db,business,mode,zoneCode,total){
  need(['collection','delivery'].includes(mode),'invalid_fulfilment');
  const s=await db.prepare('SELECT revision,collection,delivery FROM pcom_checkout_settings WHERE business_id=?').bind(business).first();
  need(s&&s[mode]===1,'checkout_mode_disabled');
  let fee=0,zone=null,zoneRow=null,feeRow=null;
  if(mode==='delivery'){
    zoneRow=await db.prepare('SELECT revision,zones FROM delivery_zone_revisions WHERE business_id=? AND revision<=? ORDER BY revision DESC LIMIT 1').bind(business,s.revision).first();
    const zones=zoneRow?JSON.parse(zoneRow.zones):[];
    if(zones.length){
      zone=zones.find(z=>z.code===zoneCode);need(zone&&zone.currency===total.currency,'delivery_zone_unavailable');fee=zone.amount_minor;
    }else{
      need(zoneCode==null,'delivery_zone_not_applicable');
      feeRow=await db.prepare('SELECT revision,currency,amount_minor FROM pcom_delivery_fee_rules WHERE business_id=? ORDER BY revision DESC LIMIT 1').bind(business).first();
      fee=feeRow?.amount_minor??0;need(!fee||feeRow.currency===total.currency,'delivery_currency_mismatch');
    }
    need(int(fee,0,1e12)&&int(total.amount_minor+fee,0,1e14),'checkout_amount_limit');
  }else need(zoneCode==null,'delivery_zone_not_applicable');
  return {settings_revision:s.revision,mode,payment_method:'cash_on_'+mode,currency:total.currency,amount_minor:total.amount_minor+fee,delivery_fee_minor:fee,zone,zoneRow,feeRow};
}
const publicTerms=t=>({settings_revision:t.settings_revision,mode:t.mode,payment_method:t.payment_method,currency:t.currency,amount_minor:t.amount_minor,delivery_fee_minor:t.delivery_fee_minor,...(t.zone?{zone_code:t.zone.code}:{})});

export async function quoteCheckout(db,request,secret,d,ip){
  requireId(request);need(typeof secret==='string'&&/^[a-f0-9]{64}$/.test(secret),'not_found');
  const {zone_code,...rest}=d??{};
  const isPreview=keys(rest)==='mode',isCommit=keys(rest)===SHAPE&&keys(d.consent).replace(',zone_code','')===CONSENT;
  need(isPreview||isCommit,'invalid_checkout_quote');
  need(zone_code===undefined||typeof zone_code==='string'&&/^[a-z0-9_-]{1,32}$/i.test(zone_code),'invalid_checkout_quote');
  await limitRequests(db,'quote-checkout:'+trustedOrigin(ip),30);
  const key=sha(secret);
  // Idempotent replay: an already converted request returns its order only for the identical payload.
  const done=await db.prepare("SELECT o.id,o.payload_hash,o.business_id FROM reservation_conversions c JOIN commerce_orders o ON o.business_id=c.business_id AND o.id=c.order_id JOIN commercial_requests r ON r.business_id=c.business_id AND r.id=c.request_id WHERE c.request_id=? AND r.request_hash=? AND EXISTS(SELECT 1 FROM pcom_checkout_orders x WHERE x.business_id=o.business_id AND x.order_id=o.id)").bind(request,key).first();
  const fp=isCommit?sha(canon(['quote-checkout',request,d])):null;
  if(done){
    if(isCommit)need(done.payload_hash===fp,'idempotency_conflict');
    return {...await guestOrder(db,secret,done.id),checkout:await checkoutView(db,secret,null,done.id),status:'converted',created:false};
  }
  const row0=await db.prepare('SELECT revision FROM commercial_requests WHERE id=? AND request_hash=?').bind(request,key).first();
  need(row0,'not_found');
  const expected=isCommit?d.expected_revision:row0.revision;need(int(expected,1,1e9),'invalid_revision');
  const {r,doc}=await estimate(db,request,key,expected,true);
  const total=JSON.parse(doc).totals[0],t=await terms(db,r.business_id,rest.mode,zone_code,total);
  if(isPreview)return {status:'preview',request_revision:r.revision,estimate:JSON.parse(doc),checkout:publicTerms(t)};
  const c=d.consent;
  need(c.accepted===true&&c.payment_method===t.payment_method&&int(c.settings_revision,1,1e9)&&int(c.amount_minor,0,1e14),'explicit_checkout_consent_required');
  need(c.settings_revision===t.settings_revision&&c.currency===t.currency&&c.amount_minor===t.amount_minor&&(c.zone_code??null)===(t.zone?.code??null),'checkout_terms_changed');
  const name=clean(d.customer_name,100),phone=clean(d.customer_phone,20);need(/^\+[1-9][0-9]{7,14}$/.test(phone),'invalid_customer_phone');
  const address=clean(d.delivery_destination,240,d.mode==='collection');need(d.mode==='collection'?address==='':address.length>0,'invalid_customer_details');
  const o=randomId(),ev=randomId(),b=r.business_id;
  const marker=JSON.stringify({conversion_authorized:true,total,checkout:publicTerms(t)});
  const rowGuard="id=? AND business_id=?";
  // Settings, zone and fee revisions are re-checked inside the write statement that creates the order.
  let guard="EXISTS(SELECT 1 FROM pcom_checkout_settings x WHERE x.business_id=r.business_id AND x."+d.mode+"=1 AND x.revision=?)";const args=[t.settings_revision];
  if(d.mode==='delivery'){
    guard+=" AND COALESCE((SELECT MAX(z.revision) FROM delivery_zone_revisions z WHERE z.business_id=r.business_id AND z.revision<=?),0)=?";args.push(t.settings_revision,t.zoneRow?.revision??0);
    if(!t.zone){guard+=" AND COALESCE((SELECT MAX(f.revision) FROM pcom_delivery_fee_rules f WHERE f.business_id=r.business_id),0)=?";args.push(t.feeRow?.revision??0);}
  }
  await atomic(db,[
    db.prepare("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) SELECT ?,r.business_id,r.catalogue_id,r.branch_id,r.destination_kind,r.destination_id,r.publication_version,r.request_hash,?,?,'Accepted quotation checkout','submitted',unixepoch(),unixepoch() FROM commercial_requests r WHERE r.id=? AND r.request_hash=? AND r.revision=? AND r.payload=? AND r.offer=? AND "+guard+" AND "+contextFor(true)+" AND (SELECT COUNT(*) FROM commerce_orders q WHERE q.business_id=r.business_id AND q.state='submitted')<500 AND "+GUARD+" ON CONFLICT(request_hash) DO NOTHING").bind(o,fp,doc,request,key,expected,r.payload,r.offer,...args),
    db.prepare("INSERT INTO pcom_checkout_orders SELECT business_id,id,?,?,?,?,?,?,?,?,created_at FROM commerce_orders WHERE "+rowGuard).bind(t.settings_revision,d.mode,t.payment_method,t.currency,t.amount_minor,name,phone,address,o,b),
    db.prepare("INSERT INTO order_fulfilment SELECT business_id,id,?,1,created_at FROM commerce_orders WHERE "+rowGuard).bind(d.mode,o,b),
    db.prepare("INSERT INTO pcom_fulfilment_progress SELECT business_id,id,'pending',1,created_at FROM commerce_orders WHERE "+rowGuard).bind(o,b),
    db.prepare("INSERT INTO pcom_fulfilment_events SELECT ?,business_id,id,1,'pending',NULL,created_at FROM commerce_orders WHERE "+rowGuard).bind(ev,o,b),
    ...(t.zone?[db.prepare("INSERT INTO checkout_zone_agreements SELECT business_id,id,?,? FROM commerce_orders WHERE "+rowGuard).bind(t.zone.code,t.zoneRow.revision,o,b)]:[]),
    db.prepare("INSERT INTO commerce_order_events(business_id,order_id,actor_id,state,created_at) SELECT business_id,id,NULL,'submitted',created_at FROM commerce_orders WHERE "+rowGuard).bind(o,b),
    db.prepare("INSERT INTO reservation_conversions SELECT business_id,?,?,?,id,created_at FROM commerce_orders WHERE "+rowGuard).bind(request,expected,doc,o,b),
    db.prepare("UPDATE commercial_requests SET state='completed',revision=revision+1,updated_at=unixepoch() WHERE id=? AND business_id=? AND revision=? AND EXISTS(SELECT 1 FROM commerce_orders WHERE "+rowGuard+")").bind(request,b,expected,o,b),
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,id,NULL,'completed',?,updated_at FROM commercial_requests WHERE id=? AND business_id=? AND state='completed' AND revision=?+1 AND EXISTS(SELECT 1 FROM commerce_orders WHERE "+rowGuard+")").bind(marker,request,b,expected,o,b)
  ]);
  const made=await db.prepare("SELECT id FROM commerce_orders WHERE id=? AND business_id=?").bind(o,b).first();
  need(made,'quote_conversion_unavailable');
  return {...await guestOrder(db,secret,o),checkout:await checkoutView(db,secret,null,o),status:'converted',created:true};
}

/** Public checkout choices for a guest holding an ACCEPTED quotation: modes, delivery zones/fee. Only data the guest must see before consenting. */
export async function checkoutOptions(db,request,secret,ip){
  requireId(request);need(typeof secret==='string'&&/^[a-f0-9]{64}$/.test(secret),'not_found');
  await limitRequests(db,'quote-checkout-options:'+trustedOrigin(ip),60);
  const r=await db.prepare("SELECT business_id FROM commercial_requests WHERE id=? AND request_hash=? AND state='accepted' AND "+GUARD).bind(request,sha(secret)).first();
  need(r,'not_found');
  const s=await db.prepare('SELECT revision,collection,delivery FROM pcom_checkout_settings WHERE business_id=?').bind(r.business_id).first();
  if(!s)return {collection:false,delivery:false,pricing:{type:'none'}};
  let pricing={type:'none'};
  if(s.delivery===1){
    const z=await db.prepare('SELECT zones FROM delivery_zone_revisions WHERE business_id=? AND revision<=? ORDER BY revision DESC LIMIT 1').bind(r.business_id,s.revision).first(),zones=z?JSON.parse(z.zones):[];
    if(zones.length)pricing={type:'zones',zones:zones.map(({code,label,amount_minor,currency})=>({code,label,amount_minor,currency}))};
    else{const f=await db.prepare('SELECT currency,amount_minor FROM pcom_delivery_fee_rules WHERE business_id=? ORDER BY revision DESC LIMIT 1').bind(r.business_id).first();if(f&&f.amount_minor>0)pricing={type:'flat',amount_minor:f.amount_minor,currency:f.currency};}
  }
  return {collection:s.collection===1,delivery:s.delivery===1,pricing};
}
