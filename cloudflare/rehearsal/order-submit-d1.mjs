// Local-only guest orders and cash checkout, including persisted delivery zones.
import {createHash} from 'node:crypto';
import {GUARD,AUTH,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const digits={USD:2,EUR:2,GBP:2,KWD:3,UGX:0,AED:2,SAR:2,QAR:2,JPY:0,INR:2,BDT:2,KES:2};
function need(ok,code){if(!ok)throw Error(code);}
function exact(v,keys){return v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys;}
function int(n,min,max){return Number.isSafeInteger(n)&&n>=min&&n<=max;}
function canon(v){if(Array.isArray(v))return '['+v.map(canon).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>canon(k)+':'+canon(v[k])).join(',')+'}';return JSON.stringify(v).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));}
function tracking(v){need(typeof v==='string'&&/^[a-f0-9]{64}$/.test(v),'invalid_request_token');return sha(v);}
function clean(v,n){need(typeof v==='string'&&[...v].length<=n&&v.trim()&&!/[\x00-\x1f\x7f\ud800-\udfff]/u.test(v),'invalid_customer_details');return v.trim();}
function basket(d){
  need(int(d.version,1,1e9)&&Array.isArray(d.lines)&&d.lines.length>=1&&d.lines.length<=50,'invalid_basket');
  const seen=new Set();
  for(const l of d.lines){
    need(exact(l,'entry_id,quantity,variant_sku')&&(l.variant_sku===null||typeof l.variant_sku==='string'&&/^[\x20-\x7e]{1,64}$/.test(l.variant_sku))&&int(l.quantity,1,100),'unsupported_order_line');
    requireId(l.entry_id);const key=l.entry_id+':'+(l.variant_sku||'').toLowerCase();need(!seen.has(key),'duplicate_line');seen.add(key);
  }
  return {version:d.version,lines:d.lines};
}
// UAT-01: entries the merchant has marked sold out, withdrawn or archived are refused immediately in every ordering path, even before the
// live menu is refreshed. The published snapshot is checked too, so a stale draft can never re-enable a sold-out item.
export async function blockedEntries(db,catalogue){
  const r=await db.batch([
    db.prepare("SELECT d.entry_id FROM product_details d JOIN catalogues c ON c.business_id=d.business_id AND c.id=d.catalogue_id WHERE c.id=? AND json_extract(d.details,'$.specifications.Availability')='Temporarily unavailable'").bind(catalogue),
    db.prepare("SELECT x.entry_id FROM entry_lifecycle x JOIN catalogues c ON c.business_id=x.business_id AND c.id=x.catalogue_id WHERE c.id=?").bind(catalogue)
  ]);
  return new Set([...r[0].results,...r[1].results].map(x=>x.entry_id));
}
function estimate(snapshot,order,blocked=new Set()){
  need(snapshot.storefront?.show_prices!==false&&Array.isArray(snapshot.entries),'prices_not_displayed');
  let currency=null,total=0;
  const lines=order.lines.map(l=>{
    const e=snapshot.entries.find(x=>x.id===l.entry_id),d=e?.details,p=d?.price;
    need(e?.kind==='product'&&p&&!d.production,'unsupported_order_line');
    need(!blocked.has(l.entry_id)&&d.specifications?.Availability!=='Temporarily unavailable','item_unavailable');
    const variants=d.variants??[],variant=variants.find(v=>v.sku===l.variant_sku);
    need(variants.length?!!variant:l.variant_sku===null,'invalid_variant');
    if(variant)need(Object.entries(variant.options).every(([k,v])=>/^[\x20-\x7e]+$/.test(k)&&typeof v==='string'&&/^[\x20-\x7e]+$/.test(v)),'unsupported_variant_options');
    need(Object.hasOwn(digits,p.currency)&&int(p.amount_minor,0,1e12),'invalid_price');
    let unit=p.discount_minor??p.amount_minor;
    need(int(unit,0,p.amount_minor),'invalid_price');
    if(variant?.amount_minor!=null){need(int(variant.amount_minor,0,1e12),'invalid_price');unit=variant.amount_minor;}else for(const tier of p.bulk??[]){need(int(tier.min_quantity,2,1e6)&&int(tier.unit_amount_minor,0,1e12),'invalid_price');if(l.quantity>=tier.min_quantity)unit=tier.unit_amount_minor;}
    need(currency===null||currency===p.currency,'mixed_currency_order');currency=p.currency;
    const subtotal=unit*l.quantity;total+=subtotal;need(int(total,0,1e14),'order_amount_limit');
    return {...l,name:e.name,options:variant?.options??{},currency,unit_amount_minor:unit,subtotal_minor:subtotal};
  });
  return {version:order.version,lines,totals:[{currency,amount_minor:total,minor_unit_digits:digits[currency]}],status:'estimate_only',order_created:false,stock_reserved:false,tax_and_fulfilment_included:false};
}
import {FREE_ORDERS} from './free-gates-d1.mjs';
const POLICY="EXISTS(SELECT 1 FROM platform_controls p WHERE p.id=1 AND p.orders_paused=0) AND NOT EXISTS(SELECT 1 FROM business_governance g WHERE g.business_id=c.business_id AND g.state='paused') AND EXISTS(SELECT 1 FROM licence_policy p WHERE p.id=1 AND (EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id=c.business_id AND l.status='active' AND l.starts_at<=unixepoch() AND l.expires_at>unixepoch()) OR (p.strict=0 AND NOT EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id=c.business_id)))) AND NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=c.business_id AND (p.orders=0 OR p.publication=0)) AND NOT EXISTS(SELECT 1 FROM pcom_entitlements e WHERE e.business_id=c.business_id AND e.tier='display') AND "+FREE_ORDERS('c.business_id')+" AND EXISTS(SELECT 1 FROM order_settings s WHERE s.business_id=c.business_id AND s.catalogue_id=c.id AND s.enabled=1) AND (SELECT COUNT(*) FROM commerce_orders o WHERE o.business_id=c.business_id AND o.state='submitted')<500";
const QUANTITY="NOT EXISTS(SELECT 1 FROM json_each(?,'$.lines') l JOIN industry_quantity_rules q ON q.business_id=c.business_id AND q.catalogue_id=c.id AND q.entry_id=json_extract(l.value,'$.entry_id') WHERE json_extract(l.value,'$.quantity')<q.minimum OR json_extract(l.value,'$.quantity')%q.multiple<>0)";
async function existing(db,hash,fp){
  const row=await db.prepare("SELECT id,business_id,catalogue_id,state,revision,payload_hash,snapshot FROM commerce_orders WHERE request_hash=? AND "+GUARD).bind(hash).first();
  if(!row)return null;
  need(row.payload_hash===fp,'idempotency_conflict');
  const {payload_hash,snapshot,...safe}=row;
  return {...safe,estimate:JSON.parse(snapshot),created:false,payment_taken:false};
}
async function submit(db,key,d,ip,checkout,table=null){
  const delivery=checkout==='delivery';
  requireId(key);
  const shape='consent,customer_name,customer_phone,delivery_destination,lines,mode,request_token,version';
  need(checkout?(exact(d,shape)||(delivery&&exact(d,shape+',zone_code'))):exact(d,'lines,request_token,version'),'invalid_order');
  const hash=tracking(d.request_token),order=basket(d);
  let name,phone,address='',zone=null,feeRow=null,zoneRow=null,fee=0;
  if(checkout){
    need(d.mode===checkout&&(delivery||d.delivery_destination===''&&d.zone_code===undefined&&d.consent?.zone_code===undefined)&&(exact(d.consent,'accepted,amount_minor,currency,payment_method,settings_revision')||(delivery&&exact(d.consent,'accepted,amount_minor,currency,payment_method,settings_revision,zone_code')))&&d.consent.accepted===true&&d.consent.payment_method==='cash_on_'+checkout&&int(d.consent.settings_revision,1,1e9)&&int(d.consent.amount_minor,0,1e14),'explicit_checkout_consent_required');
    if(delivery)address=clean(d.delivery_destination,240);
    name=clean(d.customer_name,100);phone=clean(d.customer_phone,20);need(/^\+[1-9][0-9]{7,14}$/.test(phone),'invalid_customer_phone');
  }
  const {request_token,...payload}=d;
  const fp=sha(canon(checkout?(table?['pcom_checkout',key,payload,['table',table.qr]]:['pcom_checkout',key,payload]):['store',key,order]));
  await limitRequests(db,'order-submit:'+trustedOrigin(ip),30);
  const old=await existing(db,hash,fp);if(old)return old;
  // R02F distributed-abuse buckets (proposed defaults, pending Owner review): per destination and platform-wide, so many clients cannot collectively flood one business
  // or the platform. Retries of an existing order (above) are never throttled by them.
  await limitRequests(db,'order-submit-dest:'+key,240);await limitRequests(db,'order-submit-global',3000);
  // Read immutable publication then verify its version and exact bytes again
  // inside the write transaction. No price or total from caller is trusted.
  const source=checkout?
    "SELECT c.id,c.business_id,c.public_version,v.snapshot FROM pcom_storefronts s JOIN catalogues c ON c.business_id=s.business_id AND c.id=s.catalogue_id JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE s.business_id=? AND c.status='published'":
    "SELECT c.id,c.business_id,c.public_version,v.snapshot FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.id=? AND c.status='published'";
  const pub=await db.prepare(source+' AND '+GUARD).bind(key).first();
  need(pub&&pub.public_version===order.version,'publication_changed');
  // Table-code order: same published version, same business, the owner's opt-in is in the bytes verified again inside the write, and only collection (serve at the table, pay the business directly).
  if(table)need(checkout==='collection'&&pub.id===table.catalogue_id&&pub.business_id===table.business_id&&JSON.parse(pub.snapshot).storefront?.business_link?.table_ordering===true,'table_ordering_disabled');
  const est=estimate(JSON.parse(pub.snapshot),order,await blockedEntries(db,pub.id)),doc=JSON.stringify(est),total=est.totals[0],o=randomId(),event=randomId();
  if(delivery){
    zoneRow=await db.prepare('SELECT revision,zones FROM delivery_zone_revisions WHERE business_id=? AND revision<=? ORDER BY revision DESC LIMIT 1').bind(key,d.consent.settings_revision).first();
    const zones=zoneRow?JSON.parse(zoneRow.zones):[];
    if(zones.length){
      zone=zones.find(z=>z.code===d.zone_code);
      need(zone&&d.consent.zone_code===zone.code&&zone.currency===total.currency,'delivery_zone_unavailable');
      fee=zone.amount_minor;
    }else{
      need(d.zone_code==null&&d.consent.zone_code==null,'delivery_zone_not_applicable');
      feeRow=await db.prepare('SELECT revision,currency,amount_minor FROM pcom_delivery_fee_rules WHERE business_id=? ORDER BY revision DESC LIMIT 1').bind(key).first();
      fee=feeRow?.amount_minor??0;
      need(!fee||feeRow.currency===total.currency,'delivery_currency_mismatch');
    }
    need(int(fee,0,1e12)&&int(total.amount_minor+fee,0,1e14),'checkout_amount_limit');
  }
  if(checkout)need(d.consent.currency===total.currency&&d.consent.amount_minor===total.amount_minor+fee,'checkout_terms_changed');
  let modeGuard=checkout?
    "EXISTS(SELECT 1 FROM pcom_storefronts s JOIN pcom_checkout_settings x ON x.business_id=s.business_id WHERE s.business_id=c.business_id AND s.catalogue_id=c.id AND x."+checkout+"=1 AND x.revision=?)":
    "NOT EXISTS(SELECT 1 FROM pcom_storefronts s WHERE s.business_id=c.business_id AND s.catalogue_id=c.id)";
  const args=[o,table?table.branch_id:null,table?'q':'store',table?table.qr:pub.id,order.version,hash,fp,doc,checkout?(table?'Table: '+table.context:'Personal storefront checkout'):'',pub.business_id,pub.id,order.version,pub.snapshot,doc,...(checkout?[d.consent.settings_revision]:[])];
  if(delivery){
    // Revalidate the latest applicable immutable revisions inside the write.
    modeGuard+=" AND COALESCE((SELECT MAX(z.revision) FROM delivery_zone_revisions z WHERE z.business_id=c.business_id AND z.revision<=?),0)=?";
    args.push(d.consent.settings_revision,zoneRow?.revision??0);
    if(!zone){
      modeGuard+=" AND COALESCE((SELECT MAX(f.revision) FROM pcom_delivery_fee_rules f WHERE f.business_id=c.business_id),0)=?";
      args.push(feeRow?.revision??0);
    }
  }
  if(table){ // the table code must still be an active table code of this business and storefront, for this branch, at the moment of the write
    modeGuard+=" AND EXISTS(SELECT 1 FROM qr_destinations q WHERE q.id=? AND q.business_id=c.business_id AND q.catalogue_id=c.id AND q.kind='table' AND q.status='active' AND q.branch_id=?)";
    args.push(table.qr,table.branch_id);
  }
  const statements=[db.prepare("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) SELECT ?,c.business_id,c.id,?,?,?,?,?,?,?,?,'submitted',unixepoch(),unixepoch() FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.business_id=? AND c.id=? AND c.status='published' AND c.public_version=? AND v.snapshot=? AND "+GUARD+" AND "+POLICY+" AND "+QUANTITY+" AND "+modeGuard+" ON CONFLICT(request_hash) DO NOTHING").bind(...args)];
  if(checkout)statements.push(
    db.prepare("INSERT INTO pcom_checkout_orders SELECT business_id,id,?,?,?,?,?,?,?,?,created_at FROM commerce_orders WHERE id=? AND business_id=?").bind(d.consent.settings_revision,checkout,'cash_on_'+checkout,total.currency,total.amount_minor+fee,name,phone,address,o,pub.business_id),
    db.prepare("INSERT INTO order_fulfilment SELECT business_id,id,?,1,created_at FROM commerce_orders WHERE id=? AND business_id=?").bind(checkout,o,pub.business_id),
    db.prepare("INSERT INTO pcom_fulfilment_progress SELECT business_id,id,'pending',1,created_at FROM commerce_orders WHERE id=? AND business_id=?").bind(o,pub.business_id),
    db.prepare("INSERT INTO pcom_fulfilment_events SELECT ?,business_id,id,1,'pending',NULL,created_at FROM commerce_orders WHERE id=? AND business_id=?").bind(event,o,pub.business_id)
  );
  if(zone)statements.push(db.prepare("INSERT INTO checkout_zone_agreements SELECT business_id,id,?,? FROM commerce_orders WHERE id=? AND business_id=?").bind(zone.code,zoneRow.revision,o,pub.business_id));
  statements.push(db.prepare("INSERT INTO commerce_order_events(business_id,order_id,actor_id,state,created_at) SELECT business_id,id,NULL,'submitted',created_at FROM commerce_orders WHERE id=? AND business_id=?").bind(o,pub.business_id));
  await atomic(db,statements);
  const row=await existing(db,hash,fp);need(row,'order_unavailable_or_terms_changed');
  return {...row,created:row.id===o};
}
export const submitStoreOrder=(db,catalogue,d,ip)=>submit(db,catalogue,d,ip,false);
export const submitCollectionCheckout=(db,business,d,ip)=>submit(db,business,d,ip,'collection');
export const submitTableCheckout=(db,ctx,d,ip)=>submit(db,ctx.business_id,d,ip,'collection',ctx);
export const submitDeliveryCheckout=(db,business,d,ip)=>submit(db,business,d,ip,'delivery');
// Collection-only merchant transitions: no delivery or zone bypass. The
// checkout consent remains immutable. Progress history and order history
// are recorded in the same batch as their respective state changes.
async function advanceCheckoutOrder(db,token,business,order,target,expected,mode){
  requireId(business);requireId(order);need(int(expected,1,1e9),'invalid_revision');
  const choices={in_progress:'accepted',ready:'in_progress',fulfilled:'ready',rejected:'submitted',cancelled:'submitted'};
  need(Object.hasOwn(choices,target),'invalid_transition');
  const hash=await hashToken(token),audit=randomId(),event=randomId(),cancel=['rejected','cancelled'].includes(target);
  const witness="EXISTS(SELECT 1 FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=?)";
  const stmts=[
    db.prepare("INSERT INTO identity_audit SELECT ?,o.business_id,a.user_id,?,o.id,unixepoch() FROM commerce_orders o JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id JOIN pcom_fulfilment_progress f ON f.business_id=o.business_id AND f.order_id=o.id JOIN ("+AUTH+") a WHERE o.business_id=? AND o.id=? AND o.revision=? AND o.state=? AND x.mode=? AND (?<>'fulfilled' OR f.state='completed')").bind(audit,'order.'+target,business,hash,business,order,expected,choices[target],mode,target),
    db.prepare("UPDATE commerce_orders SET state=?,revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND revision=? AND "+witness).bind(target,business,order,expected,audit,business,order)
  ];
  if(cancel)stmts.push(
    db.prepare("UPDATE pcom_fulfilment_progress SET state='cancelled',revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND order_id=? AND "+witness).bind(business,order,audit,business,order),
    db.prepare("INSERT INTO pcom_fulfilment_events SELECT ?,f.business_id,f.order_id,f.revision,f.state,a.actor_id,f.updated_at FROM pcom_fulfilment_progress f JOIN identity_audit a ON a.business_id=f.business_id AND a.target_id=f.order_id WHERE a.id=? AND f.business_id=? AND f.order_id=?").bind(event,audit,business,order)
  );
  stmts.push(db.prepare("INSERT INTO commerce_order_events(business_id,order_id,actor_id,state,created_at) SELECT o.business_id,o.id,a.actor_id,o.state,a.created_at FROM commerce_orders o JOIN identity_audit a ON a.business_id=o.business_id AND a.target_id=o.id WHERE a.id=? AND o.business_id=? AND o.id=?").bind(audit,business,order),
    db.prepare("SELECT id,state,revision FROM commerce_orders WHERE business_id=? AND id=? AND "+witness).bind(business,order,audit,business,order));
  const r=await atomic(db,stmts);need(r.at(-1).results.length===1,'order_unavailable_or_stale');return r.at(-1).results[0];
}
export async function advanceCollectionProgress(db,token,business,order,target,expected){
  requireId(business);requireId(order);need(int(expected,1,1e9)&&['ready','completed'].includes(target),'invalid_transition');
  const hash=await hashToken(token),audit=randomId(),event=randomId(),from=target==='ready'?'pending':'ready';
  const witness="EXISTS(SELECT 1 FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=?)";
  const r=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,f.business_id,a.user_id,?,f.order_id,unixepoch() FROM pcom_fulfilment_progress f JOIN commerce_orders o ON o.business_id=f.business_id AND o.id=f.order_id JOIN pcom_checkout_orders x ON x.business_id=f.business_id AND x.order_id=f.order_id JOIN ("+AUTH+") a WHERE f.business_id=? AND f.order_id=? AND f.revision=? AND f.state=? AND o.state='ready' AND x.mode='collection'").bind(audit,'pcom.fulfilment.'+target,business,hash,business,order,expected,from),
    db.prepare("UPDATE pcom_fulfilment_progress SET state=?,revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND order_id=? AND revision=? AND "+witness).bind(target,business,order,expected,audit,business,order),
    db.prepare("INSERT INTO pcom_fulfilment_events SELECT ?,f.business_id,f.order_id,f.revision,f.state,a.actor_id,f.updated_at FROM pcom_fulfilment_progress f JOIN identity_audit a ON a.business_id=f.business_id AND a.target_id=f.order_id WHERE a.id=? AND f.business_id=? AND f.order_id=?").bind(event,audit,business,order),
    db.prepare("SELECT order_id,state,revision FROM pcom_fulfilment_progress WHERE business_id=? AND order_id=? AND "+witness).bind(business,order,audit,business,order)
  ]);
  need(r[3].results.length===1,'fulfilment_unavailable_or_stale');return r[3].results[0];
}

export const advanceCollectionOrder=(db,t,b,o,target,rev)=>advanceCheckoutOrder(db,t,b,o,target,rev,'collection');
export const advanceDeliveryOrder=(db,t,b,o,target,rev)=>advanceCheckoutOrder(db,t,b,o,target,rev,'delivery');

export async function estimateStoreOrder(db,key,d){
 requireId(key);need(exact(d,'lines,version'),'invalid_basket');const order=basket(d);
 const pub=await db.prepare("SELECT c.public_version,v.snapshot FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.id=? AND c.status='published' AND "+GUARD).bind(key).first();
 need(pub&&pub.public_version===order.version,'publication_changed');
 const est=estimate(JSON.parse(pub.snapshot),order,await blockedEntries(db,key));
 const valid=await db.prepare("SELECT c.id FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.id=? AND c.status='published' AND c.public_version=? AND v.snapshot=? AND "+GUARD+" AND "+QUANTITY).bind(key,order.version,pub.snapshot,JSON.stringify(est)).first();
 need(valid,'publication_changed');return est;
}

export async function estimatePersonalCheckout(db,business,d,ip){
 requireId(business);need(exact(d,'lines,mode,version')||exact(d,'lines,mode,version,zone_code'),'invalid_checkout_quote');
 need(['collection','delivery'].includes(d.mode),'invalid_fulfilment');
 await limitRequests(db,'checkout-quote:'+trustedOrigin(ip),90);
 const order=basket(d);
 const pub=await db.prepare("SELECT c.id,c.public_version,v.snapshot,x.revision,x.collection,x.delivery,(SELECT z.zones FROM delivery_zone_revisions z WHERE z.business_id=c.business_id AND z.revision<=x.revision ORDER BY z.revision DESC LIMIT 1) zones,(SELECT z.revision FROM delivery_zone_revisions z WHERE z.business_id=c.business_id AND z.revision<=x.revision ORDER BY z.revision DESC LIMIT 1) zone_revision,(SELECT f.amount_minor FROM pcom_delivery_fee_rules f WHERE f.business_id=c.business_id ORDER BY revision DESC LIMIT 1) fee,(SELECT f.currency FROM pcom_delivery_fee_rules f WHERE f.business_id=c.business_id ORDER BY revision DESC LIMIT 1) fee_currency FROM pcom_storefronts s JOIN catalogues c ON c.business_id=s.business_id AND c.id=s.catalogue_id JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version JOIN pcom_checkout_settings x ON x.business_id=s.business_id WHERE s.business_id=? AND c.status='published' AND "+GUARD+" AND "+POLICY).bind(business).first();
 need(pub&&pub.public_version===order.version&&pub[d.mode]===1,'checkout_mode_disabled');
 const est=estimate(JSON.parse(pub.snapshot),order,await blockedEntries(db,pub.id)),total=est.totals[0],zones=JSON.parse(pub.zones??'[]');
 let fee=0,zone=null;
 if(d.mode==='delivery'&&zones.length){
  zone=zones.find(z=>z.code===d.zone_code);need(zone,'delivery_zone_unavailable');need(zone.currency===total.currency,'delivery_currency_mismatch');fee=zone.amount_minor;
 }else{
  need(d.zone_code==null,'delivery_zone_not_applicable');
  if(d.mode==='delivery'){fee=pub.fee??0;need(!fee||pub.fee_currency===total.currency,'delivery_currency_mismatch');}
 }
 need(int(fee,0,1e12)&&int(total.amount_minor+fee,0,1e14),'checkout_amount_limit');
 const valid=await db.prepare("SELECT c.id FROM pcom_storefronts s JOIN catalogues c ON c.business_id=s.business_id AND c.id=s.catalogue_id JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version JOIN pcom_checkout_settings x ON x.business_id=s.business_id WHERE s.business_id=? AND c.id=? AND c.status='published' AND c.public_version=? AND v.snapshot=? AND x.revision=? AND "+GUARD+" AND "+POLICY+" AND "+QUANTITY).bind(business,pub.id,order.version,pub.snapshot,pub.revision,JSON.stringify(est)).first();
 need(valid,'checkout_terms_changed');
 return {...est,checkout:{settings_revision:pub.revision,mode:d.mode,payment_method:'cash_on_'+d.mode,currency:total.currency,amount_minor:total.amount_minor+fee,merchandise_subtotal_minor:total.amount_minor,delivery_fee_minor:fee,tax_calculated:false,live_payment_enabled:false,...(zone?{delivery_zone:{...zone,revision:pub.zone_revision,destination_verified:false}}:{})}};
}

export {estimate as estimatePublishedBasket};
