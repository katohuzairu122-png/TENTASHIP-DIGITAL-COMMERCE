// Local D1 command ports; never move money or grant production authority.
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
const currencies=new Set(['USD','EUR','GBP','KWD','UGX','AED','SAR','QAR','JPY','INR','BDT','KES']);
const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),n=>n.toString(16).padStart(2,'0')).join('');
const sum=(kind)=>"COALESCE((SELECT SUM(f.amount_minor) FROM order_finance_events f WHERE f.business_id=o.business_id AND f.order_id=o.id AND f.event_kind='"+kind+"'),0)";
const received=sum('offline_receipt'),refunded=sum('offline_refund');
const subtotal="json_extract(o.snapshot,'$.totals[0].amount_minor')";
const currency="json_extract(o.snapshot,'$.totals[0].currency')";
const due="COALESCE(x.amount_minor,"+subtotal+")";
const integrity="json_array_length(o.snapshot,'$.totals')=1 AND typeof("+subtotal+")='integer' AND "+subtotal+">=0 AND "+due+">="+subtotal+" AND (x.order_id IS NULL OR (x.currency="+currency+" AND (x.mode='delivery' OR x.amount_minor="+subtotal+")))";
export async function declareFinance(db,token,business,order,action,amount,cur,key){
  requireId(business);requireId(order);
  if(!['offline_receipt','offline_refund'].includes(action)||!Number.isSafeInteger(amount)||amount<1||amount>1e14||!currencies.has(cur)||typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw Error('invalid_finance_event');
  const hash=await hashToken(token),ident=randomId(),audit=randomId(),alert=randomId(),fp=await sha(JSON.stringify([order,action,amount,cur]));
  const cap=action==='offline_receipt'?due+'-'+received:received+'-'+refunded;
  const states=action==='offline_refund'?"o.state='fulfilled'":"o.state IN ('accepted','in_progress','ready','fulfilled')";
  const results=await atomic(db,[
    db.prepare("INSERT INTO order_finance_events SELECT ?,o.business_id,o.id,a.user_id,?,?,?,?,?,unixepoch() FROM commerce_orders o LEFT JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id JOIN ("+AUTH+") a WHERE o.business_id=? AND o.id=? AND "+states+" AND "+integrity+" AND "+currency+"=? AND ?>0 AND ?<="+cap+" ON CONFLICT(business_id,request_key) DO NOTHING").bind(ident,action,amount,cur,key,fp,business,hash,business,order,cur,amount,amount),
    db.prepare("INSERT INTO identity_audit SELECT ?,business_id,actor_id,?,order_id,created_at FROM order_finance_events WHERE id=? AND business_id=? AND order_id=?").bind(audit,'finance.'+action,ident,business,order),
    db.prepare("INSERT INTO pcom_alerts SELECT ?,'finance:'||f.id,f.business_id,'order',f.order_id,f.event_kind||'_declared',f.created_at,f.created_at FROM order_finance_events f WHERE f.id=? AND f.business_id=? AND EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=f.business_id)").bind(alert,ident,business),
    db.prepare("SELECT f.id,f.fingerprint,f.order_id FROM order_finance_events f WHERE f.business_id=? AND f.request_key=? AND EXISTS("+AUTH+")").bind(business,key,business,hash),
    db.prepare("SELECT "+currency+" AS currency,"+due+" AS amount_due_minor,"+received+" AS declared_received_minor,"+refunded+" AS declared_refunded_minor FROM commerce_orders o LEFT JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id WHERE o.business_id=? AND o.id=? AND "+integrity+" AND EXISTS("+AUTH+")").bind(business,order,business,hash)
  ]);
  const record=results[3].results[0],balance=results[4].results[0];
  if(!record||!balance)throw Error('finance_unavailable_or_balance_exceeded');
  if(record.fingerprint!==fp||record.order_id!==order)throw Error('idempotency_conflict');
  return {event_id:record.id,...balance,live_payment_enabled:false};
}
const LEGACY="NOT EXISTS(SELECT 1 FROM system_metadata WHERE key='institutional_authority_mode') AND "+GUARD;
const OPERATOR="SELECT p.id FROM platform_credentials p WHERE p.token_hash=? AND p.revoked_at IS NULL AND p.expires_at>unixepoch() AND p.role='operator' AND NOT EXISTS(SELECT 1 FROM platform_delegations d WHERE d.credential_id=p.id) AND "+LEGACY;
function reasonValue(v){
  if(typeof v!=='string'||!v.trim()||[...v.trim()].length>120||/[\x00-\x1f\ud800-\udfff]/u.test(v))throw Error('invalid_reason');
  return v.trim();
}
export async function changePlatformControls(db,token,expected,orders,requests,reason){
  if(typeof token!=='string'||!/^tcdc_admin_[A-Za-z0-9_-]{43}$/.test(token))throw Error('platform_authentication_required');
  if(!Number.isSafeInteger(expected)||expected<0||typeof orders!=='boolean'||typeof requests!=='boolean')throw Error('invalid_controls');
  const hash=await sha(token),why=reasonValue(reason);
  // RETURNING changes in the first statement are visible through changes()
  // in the immediately following audit insert. No separate authorization read.
  const results=await atomic(db,[
    db.prepare("UPDATE platform_controls SET orders_paused=?,requests_paused=?,revision=revision+1 WHERE id=1 AND revision=? AND EXISTS("+OPERATOR+") RETURNING revision").bind(+orders,+requests,expected,hash),
    db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT a.id,'controls.change',?,?,unixepoch() FROM ("+OPERATOR+") a WHERE changes()=1").bind('orders='+Number(orders)+',requests='+Number(requests),why,hash)
  ]);
  if(results[0].results.length!==1)throw Error('platform_forbidden_or_stale');
  return results[0].results[0];
}
// The existing Licensing.change method is a trusted OS operation, not an
// authenticated merchant or platform HTTP endpoint. Preserve that boundary.
// This function must only be called from the isolated trusted rehearsal runner.
export async function changeExistingLicenceLocal(db,business,action,expected,operator,reason,days=null){
  requireId(business);
  if(!Number.isSafeInteger(expected)||expected<1||!['suspend','resume','terminate','renew'].includes(action))throw Error('invalid_licence_action');
  operator=reasonValue(operator);reason=reasonValue(reason);
  if(operator.startsWith('institutional:')||(action==='renew'?(!Number.isInteger(days)||days<1||days>366):days!==null))throw Error('invalid_licence_terms');
  const state=action==='suspend'?"'suspended'":action==='resume'?"'active'":action==='terminate'?"'terminated'":'l.status';
  const expiry=action==='renew'?'MAX(l.expires_at,unixepoch())+'+(days*86400):'l.expires_at';
  const allowed=action==='suspend'?"l.status='active'":action==='resume'?"l.status='suspended' AND l.expires_at>unixepoch()":"l.status<>'terminated'";
  // The unique next-revision licence event is created from the prior row
  // only on a valid transition. Its snapshot is the exact subsequent state.
  const results=await atomic(db,[
    db.prepare("INSERT INTO licence_events(business_id,revision,action,operator,reason,snapshot,created_at) SELECT l.business_id,l.revision+1,?,?,?,json_object('business_id',l.business_id,'plan_id',l.plan_id,'plan_version',l.plan_version,'status',"+state+",'starts_at',l.starts_at,'expires_at',"+expiry+",'revision',l.revision+1,'deployment_mode',l.deployment_mode),unixepoch() FROM commercial_licences l WHERE l.business_id=? AND l.revision=? AND "+allowed+" AND "+LEGACY+" RETURNING revision").bind(action,operator,reason,business,expected),
    db.prepare("UPDATE commercial_licences SET status=json_extract((SELECT snapshot FROM licence_events WHERE business_id=? AND revision=?),'$.status'),expires_at=json_extract((SELECT snapshot FROM licence_events WHERE business_id=? AND revision=?),'$.expires_at'),revision=revision+1 WHERE business_id=? AND revision=? AND changes()=1 RETURNING business_id,status,revision,expires_at").bind(business,expected+1,business,expected+1,business,expected)
  ]);
  if(results[0].results.length!==1||results[1].results.length!==1)throw Error('licence_unavailable_or_stale');
  return results[1].results[0];
}
