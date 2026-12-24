// Original settings contracts, scoped atomic mutations. No payment activation.
import {AUTH,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {need,label} from './onboarding-d1.mjs';
import {requestGate} from './booking-capacity-d1.mjs';
import {merchantCheckoutSettings} from './checkout-finance-http-d1.mjs';
const owner=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'");
import {FREE_ORDERS} from './free-gates-d1.mjs';
const licence=b=>"EXISTS(SELECT 1 FROM licence_policy p WHERE p.id=1 AND (EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id="+b+" AND l.status='active' AND l.starts_at<=unixepoch() AND l.expires_at>unixepoch()) OR (p.strict=0 AND NOT EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id="+b+"))))";
const orders=b=>"EXISTS(SELECT 1 FROM platform_controls p WHERE p.id=1 AND p.orders_paused=0) AND NOT EXISTS(SELECT 1 FROM business_governance p WHERE p.business_id="+b+" AND p.state='paused') AND NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id="+b+" AND p.orders=0) AND NOT EXISTS(SELECT 1 FROM pcom_entitlements p WHERE p.business_id="+b+" AND p.tier='display') AND "+FREE_ORDERS(b)+" AND "+licence(b);
const modes=['product','appointment','table','room','quote'];
export async function catalogueSettings(db,token,b,k,kind,d=null){
 requireId(b);requireId(k);const h=await hashToken(token),a=randomId(),ordering=kind==='ordering';
 const scope="c.business_id=? AND c.id=? AND EXISTS("+AUTH+")",args=[b,k,b,h];
 const statements=[];
 if(d!==null){
  need(typeof d.enabled==='boolean'&&(ordering||modes.includes(d.kind)),'invalid_settings');
  const gate=ordering?orders('c.business_id'):requestGate('c.business_id')+" AND NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=c.business_id AND p."+(d.kind==='appointment'?'appointments':'requests')+"=0)";
  const audit=ordering?'orders.settings':'requests.settings';
  statements.push(db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,a.user_id,?,c.id,unixepoch() FROM catalogues c JOIN ("+AUTH+") a WHERE c.business_id=? AND c.id=? AND (?=0 OR ("+gate+"))").bind(a,audit,b,h,b,k,+d.enabled));
  const witness="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)";
  statements.push(ordering?db.prepare("INSERT INTO order_settings SELECT ?,?,? WHERE "+witness+" ON CONFLICT(business_id,catalogue_id) DO UPDATE SET enabled=excluded.enabled").bind(b,k,+d.enabled,a,b,k):db.prepare("INSERT INTO request_modes SELECT ?,?,?,? WHERE "+witness+" ON CONFLICT(business_id,catalogue_id,kind) DO UPDATE SET enabled=excluded.enabled").bind(b,k,d.kind,+d.enabled,a,b,k));
 }
 statements.push(db.prepare("SELECT c.id FROM catalogues c WHERE "+scope).bind(...args));
 statements.push(db.prepare(ordering?"SELECT s.enabled FROM order_settings s JOIN catalogues c ON c.business_id=s.business_id AND c.id=s.catalogue_id WHERE "+scope:"SELECT s.kind,s.enabled FROM request_modes s JOIN catalogues c ON c.business_id=s.business_id AND c.id=s.catalogue_id WHERE "+scope).bind(...args));
 const r=await atomic(db,statements);need(r.at(-2).results.length===1);if(d!==null)need(r[0].meta.changes===1,'settings_unavailable');
 return ordering?{enabled:!!r.at(-1).results[0]?.enabled}:Object.fromEntries(modes.map(m=>[m,r.at(-1).results.some(x=>x.kind===m&&x.enabled===1)]));
}
const currencies=new Set(['USD','EUR','GBP','KWD','UGX','AED','SAR','QAR','JPY','INR','BDT','KES']);
function amount(x){return Number.isSafeInteger(x)&&x>=0&&x<=1e12;}
export async function configureCheckout(db,token,b,d){
 requireId(b);need(typeof d.collection==='boolean'&&typeof d.delivery==='boolean'&&Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=0,'invalid_settings');
 const fee=Object.hasOwn(d,'delivery_fee_minor'),currency=Object.hasOwn(d,'delivery_currency'),zones=Object.hasOwn(d,'delivery_zones');
 need(fee===currency&&(!fee||amount(d.delivery_fee_minor)&&(d.delivery_fee_minor===0?d.delivery_currency===null:currencies.has(d.delivery_currency))),'invalid_delivery_fee');
 let normalized=[];
 if(zones){need(Array.isArray(d.delivery_zones)&&d.delivery_zones.length<=30,'invalid_delivery_zones');const seen=new Set();normalized=d.delivery_zones.map(z=>{need(z&&Object.keys(z).sort().join(',')==='amount_minor,code,currency,label'&&typeof z.code==='string'&&/^[a-z0-9][a-z0-9_-]{0,31}$/.test(z.code)&&!seen.has(z.code)&&currencies.has(z.currency)&&amount(z.amount_minor),'invalid_delivery_zone');seen.add(z.code);return {code:z.code,label:label(z.label,100),currency:z.currency,amount_minor:z.amount_minor};}).sort((a,b)=>a.code<b.code?-1:a.code>b.code?1:0);}
 const h=await hashToken(token),a=randomId(),rev=d.expected_revision+1,w="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)";
 const statements=[db.prepare("INSERT INTO identity_audit SELECT ?,s.business_id,a.user_id,'pcom.checkout.configure',s.business_id,unixepoch() FROM pcom_storefronts s JOIN ("+owner+") a LEFT JOIN pcom_checkout_settings x ON x.business_id=s.business_id WHERE s.business_id=? AND COALESCE(x.revision,0)=? AND (?=0 OR ("+orders('s.business_id')+"))").bind(a,b,h,b,d.expected_revision,+(d.collection||d.delivery))];
 if(fee)statements.push(db.prepare("INSERT INTO pcom_delivery_fee_rules SELECT ?,?,?,?,unixepoch() WHERE "+w).bind(b,rev,d.delivery_currency,d.delivery_fee_minor,a,b,b));
 if(zones)statements.push(db.prepare("INSERT INTO delivery_zone_revisions SELECT ?,?,?,actor_id,created_at FROM identity_audit WHERE id=? AND business_id=? AND target_id=?").bind(b,rev,JSON.stringify(normalized),a,b,b));
 statements.push(db.prepare("INSERT INTO pcom_checkout_settings SELECT ?,?,?,?,unixepoch() WHERE "+w+" ON CONFLICT(business_id) DO UPDATE SET revision=excluded.revision,collection=excluded.collection,delivery=excluded.delivery,updated_at=excluded.updated_at").bind(b,rev,+d.collection,+d.delivery,a,b,b));
 const r=await atomic(db,statements);need(r[0].meta.changes===1,'settings_unavailable');return merchantCheckoutSettings(db,token,b);
}
