// Local-only delivery progress. Preserve explicit zone verification and failure history.
import {AUTH,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
export async function advanceDeliveryProgress(db,token,business,order,target,expected,options={}){
  requireId(business);requireId(order);
  if(!Number.isSafeInteger(expected)||expected<1||!options||typeof options!=='object'||Array.isArray(options))throw Error('invalid_transition');
  const failure=target==='delivery_failed',dispatch=target==='dispatched';
  const from={ready:'pending',dispatched:'ready',completed:'dispatched',delivery_failed:'dispatched'}[target];
  if(!from)throw Error('invalid_transition');
  const keys=Object.keys(options);
  if(failure?(keys.length!==1||!['recipient_unavailable','address_unreachable','transport_issue','other'].includes(options.reason_code)):dispatch?(keys.some(k=>k!=='zone_destination_verified')||(keys.length&&options.zone_destination_verified!==true)):keys.length)throw Error('invalid_transition');
  const hash=await hashToken(token),audit=randomId(),event=randomId(),alert=randomId(),verify=randomId(),state=failure?'ready':target;
  const witness="EXISTS(SELECT 1 FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=?)";
  const zone="EXISTS(SELECT 1 FROM checkout_zone_agreements z WHERE z.business_id=f.business_id AND z.order_id=f.order_id)";
  const stmts=[
    db.prepare("INSERT INTO identity_audit SELECT ?,f.business_id,a.user_id,?,f.order_id,unixepoch() FROM pcom_fulfilment_progress f JOIN commerce_orders o ON o.business_id=f.business_id AND o.id=f.order_id JOIN pcom_checkout_orders x ON x.business_id=f.business_id AND x.order_id=f.order_id JOIN ("+AUTH+") a WHERE f.business_id=? AND f.order_id=? AND f.revision=? AND f.state=? AND o.state='ready' AND x.mode='delivery' AND (?=0 OR ("+zone+")=?)").bind(audit,'pcom.fulfilment.'+target,business,hash,business,order,expected,from,+dispatch,+(options.zone_destination_verified===true)),
    db.prepare("UPDATE pcom_fulfilment_progress SET state=?,revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND order_id=? AND revision=? AND "+witness).bind(state,business,order,expected,audit,business,order),
    db.prepare("INSERT INTO pcom_fulfilment_events SELECT ?,f.business_id,f.order_id,f.revision,f.state,a.actor_id,f.updated_at FROM pcom_fulfilment_progress f JOIN identity_audit a ON a.business_id=f.business_id AND a.target_id=f.order_id WHERE a.id=? AND f.business_id=? AND f.order_id=?").bind(event,audit,business,order)
  ];
  if(dispatch&&options.zone_destination_verified===true)stmts.push(db.prepare("INSERT INTO identity_audit SELECT ?,business_id,actor_id,'pcom.delivery.zone_verified',target_id,created_at FROM identity_audit WHERE id=? AND business_id=? AND target_id=?").bind(verify,audit,business,order));
  if(failure)stmts.push(
    db.prepare("INSERT INTO pcom_delivery_failures SELECT a.business_id,a.target_id,?,?,a.actor_id,a.created_at FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=?").bind(expected+1,options.reason_code,audit,business,order),
    db.prepare("INSERT INTO pcom_alerts SELECT ?,'delivery-failed:'||a.target_id||':'||?,a.business_id,'fulfilment',a.target_id,'delivery_failed',a.created_at,a.created_at FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=?").bind(alert,expected+1,audit,business,order)
  );
  stmts.push(db.prepare("SELECT order_id,state,revision FROM pcom_fulfilment_progress WHERE business_id=? AND order_id=? AND "+witness).bind(business,order,audit,business,order));
  const r=await atomic(db,stmts);if(r.at(-1).results.length!==1)throw Error('delivery_unavailable_or_stale');return r.at(-1).results[0];
}
