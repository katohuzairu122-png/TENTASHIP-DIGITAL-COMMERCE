// Store-context quotations: persisted request lines, quantity rules, immutable history.
import {AUTH,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
const currencies=new Set(['USD','EUR','GBP','KWD','UGX','AED','SAR','QAR','JPY','INR','BDT','KES']);
export async function offerQuote(db,token,business,request,expected,offer){
  requireId(business);requireId(request);
  if(!Number.isSafeInteger(expected)||expected<1||!offer||typeof offer!=='object'||Array.isArray(offer))throw Error('invalid_offer');
  const keys=Object.keys(offer).sort().join(',');
  if(!['amount_minor,currency,expires_at,terms','amount_minor,currency,expires_at,line_amounts_minor,terms'].includes(keys)||!Number.isSafeInteger(offer.amount_minor)||offer.amount_minor<1||offer.amount_minor>1e12||!currencies.has(offer.currency)||typeof offer.terms!=='string'||!offer.terms.trim()||[...offer.terms].length>1000||/[\x00-\x1f\ud800-\udfff]/u.test(offer.terms)||!Number.isSafeInteger(offer.expires_at))throw Error('invalid_offer');
  const multi=Object.hasOwn(offer,'line_amounts_minor');
  if(multi&&(!Array.isArray(offer.line_amounts_minor)||offer.line_amounts_minor.length<1||offer.line_amounts_minor.length>20||offer.line_amounts_minor.some(n=>!Number.isSafeInteger(n)||n<0||n>1e12)||offer.line_amounts_minor.reduce((a,n)=>a+n,0)!==offer.amount_minor))throw Error('invalid_contract_amounts');
  const hash=await hashToken(token),audit=randomId(),doc=JSON.stringify({...offer,terms:offer.terms.trim()});
  const lines="CASE WHEN json_type(r.payload,'$.lines')='array' THEN json_extract(r.payload,'$.lines') ELSE json_array(json(r.payload)) END";
  const policy="r.kind='quote' AND r.state IN ('submitted','offered') AND r.destination_kind='store' AND r.destination_id=r.catalogue_id AND EXISTS(SELECT 1 FROM catalogues c WHERE c.business_id=r.business_id AND c.id=r.catalogue_id AND c.status='published' AND c.public_version=r.publication_version) AND EXISTS(SELECT 1 FROM request_modes m WHERE m.business_id=r.business_id AND m.catalogue_id=r.catalogue_id AND m.kind='quote' AND m.enabled=1) AND NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=r.business_id AND p.requests=0) AND NOT EXISTS(SELECT 1 FROM pcom_entitlements e WHERE e.business_id=r.business_id AND e.tier='display') AND json_array_length("+lines+") BETWEEN 1 AND 20 AND NOT EXISTS(SELECT 1 FROM json_each("+lines+") l LEFT JOIN industry_quantity_rules q ON q.business_id=r.business_id AND q.catalogue_id=r.catalogue_id AND q.entry_id=json_extract(l.value,'$.entry_id') WHERE typeof(json_extract(l.value,'$.quantity'))<>'integer' OR json_extract(l.value,'$.quantity')<1 OR json_extract(l.value,'$.quantity')>1000000 OR (q.entry_id IS NOT NULL AND (json_extract(l.value,'$.quantity')<q.minimum OR json_extract(l.value,'$.quantity')%q.multiple<>0)))";
  const shape=multi?"json_type(r.payload,'$.lines')='array' AND json_array_length(r.payload,'$.lines')=?":"json_type(r.payload,'$.lines') IS NULL AND ?=1";
  const witness="EXISTS(SELECT 1 FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=?)";
  const results=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,r.business_id,a.user_id,'request.offer',r.id,unixepoch() FROM commercial_requests r JOIN ("+AUTH+") a WHERE r.business_id=? AND r.id=? AND r.revision=? AND ?>=unixepoch()+60 AND ?<=unixepoch()+2592000 AND "+policy+" AND "+shape).bind(audit,business,hash,business,request,expected,offer.expires_at,offer.expires_at,multi?offer.line_amounts_minor.length:1),
    db.prepare("UPDATE commercial_requests SET state='offered',offer=?,revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND revision=? AND "+witness).bind(doc,business,request,expected,audit,business,request),
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT r.business_id,r.id,a.actor_id,r.state,json_object('offer',json(r.offer)),a.created_at FROM commercial_requests r JOIN identity_audit a ON a.business_id=r.business_id AND a.target_id=r.id WHERE a.id=? AND r.business_id=? AND r.id=?").bind(audit,business,request),
    db.prepare("SELECT id,state,revision,offer FROM commercial_requests WHERE business_id=? AND id=? AND "+witness).bind(business,request,audit,business,request)
  ]);
  if(results[3].results.length!==1)throw Error('quote_offer_unavailable_or_stale');
  const row=results[3].results[0];return {...row,offer:JSON.parse(row.offer)};
}
