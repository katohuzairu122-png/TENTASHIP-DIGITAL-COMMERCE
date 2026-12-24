// Internal local-only D1 commands. All witnesses, domain writes and events
// share one batch. Unported policy paths are deliberately denied.
import {FREE_REQUESTS} from './free-gates-d1.mjs';
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
function revision(v){if(!Number.isSafeInteger(v)||v<1)throw Error('invalid_revision');}
const witness="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)";
export async function transitionHold(db,token,business,branch,item,hold,action,expected){
  for(const x of [business,branch,item,hold])requireId(x);
  revision(expected);
  if(!['release','consume','expire'].includes(action))throw Error('invalid_action');
  const hash=await hashToken(token),audit=randomId(),state={release:'released',consume:'consumed',expire:'expired'}[action];
  const delta=action==='consume'?' -r.quantity':'0';
  const expiry=action==='expire'?'r.expires_at<=unixepoch()':'r.expires_at>unixepoch()';
  const results=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,r.business_id,a.user_id,?,r.id,unixepoch() FROM inventory_reservations r JOIN inventory_stock s ON s.business_id=r.business_id AND s.branch_id=r.branch_id AND s.item_id=r.item_id JOIN ("+AUTH+") a WHERE r.business_id=? AND r.branch_id=? AND r.item_id=? AND r.id=? AND s.revision=? AND r.state='held' AND "+expiry+" AND NOT EXISTS(SELECT 1 FROM commercial_requests q WHERE q.hold_id=r.id) AND (?!='consume' OR s.on_hand>=r.quantity)").bind(audit,'inventory.'+action,business,hash,business,branch,item,hold,expected,action),
    db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) SELECT r.business_id,r.branch_id,r.item_id,a.actor_id,?,"+delta+",s.on_hand+("+delta+"),r.id,?,a.created_at FROM inventory_reservations r JOIN inventory_stock s ON s.business_id=r.business_id AND s.branch_id=r.branch_id AND s.item_id=r.item_id JOIN identity_audit a ON a.business_id=r.business_id AND a.target_id=r.id WHERE a.id=? AND r.business_id=? AND r.id=?").bind(action,action==='expire'?'reservation expired':'internal '+action,audit,business,hold),
    db.prepare("UPDATE inventory_stock SET on_hand=on_hand-CASE WHEN ?='consume' THEN (SELECT quantity FROM inventory_reservations WHERE id=? AND business_id=?) ELSE 0 END,revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=? AND revision=? AND "+witness).bind(action,hold,business,business,branch,item,expected,audit,business,hold),
    db.prepare("UPDATE inventory_reservations SET state=? WHERE business_id=? AND branch_id=? AND item_id=? AND id=? AND state='held' AND "+witness).bind(state,business,branch,item,hold,audit,business,hold),
    db.prepare("SELECT r.id,r.state,r.quantity,s.on_hand,s.revision FROM inventory_reservations r JOIN inventory_stock s ON s.business_id=r.business_id AND s.branch_id=r.branch_id AND s.item_id=r.item_id WHERE r.business_id=? AND r.branch_id=? AND r.item_id=? AND r.id=? AND "+witness).bind(business,branch,item,hold,audit,business,hold)
  ]);
  if(results[4].results.length!==1)throw Error('hold_unavailable_or_stale');
  return results[4].results[0];
}
// Expire bounded standalone holds in one atomic batch. Commercial-managed
// holds are excluded; their request state needs its own lifecycle port.
export async function sweepStandalone(db,token,business,branch,item,expected){
  for(const x of [business,branch,item])requireId(x);revision(expected);
  const hash=await hashToken(token),audit=randomId();
  const eligible="r.business_id=s.business_id AND r.branch_id=s.branch_id AND r.item_id=s.item_id AND r.state='held' AND r.expires_at<=a.created_at AND NOT EXISTS(SELECT 1 FROM commercial_requests q WHERE q.hold_id=r.id)";
  const results=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,s.business_id,m.user_id,'inventory.sweep',s.item_id,unixepoch() FROM inventory_stock s JOIN ("+AUTH+") m WHERE s.business_id=? AND s.branch_id=? AND s.item_id=? AND s.revision=? AND (SELECT COUNT(*) FROM inventory_reservations r WHERE r.business_id=s.business_id AND r.branch_id=s.branch_id AND r.item_id=s.item_id AND r.state='held' AND r.expires_at<=unixepoch() AND NOT EXISTS(SELECT 1 FROM commercial_requests q WHERE q.hold_id=r.id)) BETWEEN 1 AND 100").bind(audit,business,hash,business,branch,item,expected),
    db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) SELECT s.business_id,s.branch_id,s.item_id,a.actor_id,'expire',0,s.on_hand,r.id,'reservation expired',a.created_at FROM inventory_stock s JOIN identity_audit a ON a.business_id=s.business_id AND a.target_id=s.item_id JOIN inventory_reservations r ON "+eligible+" WHERE a.id=? AND s.business_id=? AND s.branch_id=? AND s.item_id=?").bind(audit,business,branch,item),
    db.prepare("UPDATE inventory_reservations SET state='expired' WHERE business_id=? AND branch_id=? AND item_id=? AND state='held' AND expires_at<=(SELECT created_at FROM identity_audit WHERE id=?) AND NOT EXISTS(SELECT 1 FROM commercial_requests q WHERE q.hold_id=inventory_reservations.id) AND "+witness).bind(business,branch,item,audit,audit,business,item),
    db.prepare("UPDATE inventory_stock SET revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=? AND revision=? AND "+witness).bind(business,branch,item,expected,audit,business,item),
    db.prepare("SELECT COUNT(*) AS expired FROM inventory_events e JOIN identity_audit a ON a.business_id=e.business_id AND a.target_id=e.item_id WHERE a.id=? AND e.business_id=? AND e.branch_id=? AND e.item_id=? AND e.action='expire' AND e.created_at=a.created_at").bind(audit,business,branch,item)
  ]);
  // Use statement changes, not timestamp-based history matching, for count.
  return {expired:results[2].meta.changes,revision:expected+(results[3].meta.changes===1?1:0)};
}
// Existing order state machine, excluding allocation and PCOM checkout.
export async function advanceLegacyOrder(db,token,business,order,target,expected){
  requireId(business);requireId(order);revision(expected);
  const from={rejected:'submitted',cancelled:'submitted',in_progress:'accepted',ready:'in_progress',fulfilled:'ready'}[target];
  if(!from)throw Error('unsupported_order_transition');
  const hash=await hashToken(token),audit=randomId();
  const results=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,o.business_id,a.user_id,?,o.id,unixepoch() FROM commerce_orders o JOIN ("+AUTH+") a WHERE o.business_id=? AND o.id=? AND o.revision=? AND o.state=? AND NOT EXISTS(SELECT 1 FROM pcom_checkout_orders x WHERE x.business_id=o.business_id AND x.order_id=o.id)").bind(audit,'order.'+target,business,hash,business,order,expected,from),
    db.prepare("UPDATE commerce_orders SET state=?,revision=revision+1,updated_at=(SELECT created_at FROM identity_audit WHERE id=?) WHERE business_id=? AND id=? AND revision=? AND "+witness).bind(target,audit,business,order,expected,audit,business,order),
    db.prepare("INSERT INTO commerce_order_events(business_id,order_id,actor_id,state,created_at) SELECT o.business_id,o.id,a.actor_id,o.state,a.created_at FROM commerce_orders o JOIN identity_audit a ON a.business_id=o.business_id AND a.target_id=o.id WHERE a.id=? AND o.business_id=? AND o.id=?").bind(audit,business,order),
    db.prepare("SELECT id,state,revision FROM commerce_orders WHERE business_id=? AND id=? AND "+witness).bind(business,order,audit,business,order)
  ]);
  if(results[3].results.length!==1)throw Error('order_unavailable_or_stale');
  return results[3].results[0];
}
const SIMPLE_BOOKING="r.kind IN ('appointment','table','room') AND r.resource_id IS NOT NULL AND r.starts_at>unixepoch() AND r.ends_at>r.starts_at AND COALESCE(json_extract(r.payload,'$.capacity_units'),1)=1 AND COALESCE(json_extract(r.payload,'$.service_mode'),'')<>'mobile' AND NOT EXISTS(SELECT 1 FROM booking_capacity_groups g WHERE g.business_id=r.business_id) AND NOT EXISTS(SELECT 1 FROM industry_booking_rules x WHERE x.business_id=r.business_id AND x.resource_id=r.resource_id) AND NOT EXISTS(SELECT 1 FROM pcom_service_rules x WHERE x.business_id=r.business_id AND x.resource_id=r.resource_id) AND NOT EXISTS(SELECT 1 FROM pcom_service_allocations x WHERE x.business_id=r.business_id AND x.resource_id=r.resource_id) AND NOT EXISTS(SELECT 1 FROM pcom_walkins x WHERE x.business_id=r.business_id AND x.resource_id=r.resource_id) AND NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=r.business_id) AND r.destination_kind='store' AND r.destination_id=r.catalogue_id AND EXISTS(SELECT 1 FROM catalogues c WHERE c.business_id=r.business_id AND c.id=r.catalogue_id AND c.status='published' AND c.public_version=r.publication_version) AND EXISTS(SELECT 1 FROM request_modes m WHERE m.business_id=r.business_id AND m.catalogue_id=r.catalogue_id AND m.kind=r.kind AND m.enabled=1) AND EXISTS(SELECT 1 FROM booking_resources x WHERE x.business_id=r.business_id AND x.id=r.resource_id AND x.catalogue_id=r.catalogue_id AND x.branch_id=r.branch_id AND x.kind=r.kind) AND NOT EXISTS(SELECT 1 FROM commercial_requests q WHERE q.business_id=r.business_id AND q.resource_id=r.resource_id AND q.state IN ('confirmed','completed') AND q.starts_at<r.ends_at AND q.ends_at>r.starts_at)";
// Confirm only simple bookings. Cancellation/completion and submitted
// rejection do not allocate capacity or change a commercial inventory hold.
export async function advanceRequest(db,token,business,request,action,expected){
  requireId(business);requireId(request);revision(expected);
  const choices={reject:['rejected',"r.state='submitted'"],confirm:['confirmed',"r.state='submitted' AND "+SIMPLE_BOOKING],cancel:['cancelled',"r.state='confirmed' AND r.kind IN ('appointment','table','room') AND NOT EXISTS(SELECT 1 FROM booking_attendance_outcomes ao WHERE ao.business_id=r.business_id AND ao.request_id=r.id)"],complete:['completed',"r.state='confirmed' AND r.kind IN ('appointment','table','room') AND r.ends_at<=unixepoch()"]};


  if(!Object.hasOwn(choices,action))throw Error('unsupported_request_transition');
  const [target,predicate]=choices[action],hash=await hashToken(token),audit=randomId();
  const results=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,r.business_id,a.user_id,?,r.id,unixepoch() FROM commercial_requests r JOIN ("+AUTH+") a WHERE r.business_id=? AND r.id=? AND r.revision=? AND "+predicate).bind(audit,'request.'+action,business,hash,business,request,expected),
    db.prepare("UPDATE commercial_requests SET state=?,revision=revision+1,updated_at=(SELECT created_at FROM identity_audit WHERE id=?) WHERE business_id=? AND id=? AND revision=? AND "+witness).bind(target,audit,business,request,expected,audit,business,request),
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT r.business_id,r.id,a.actor_id,r.state,'{}',a.created_at FROM commercial_requests r JOIN identity_audit a ON a.business_id=r.business_id AND a.target_id=r.id WHERE a.id=? AND r.business_id=? AND r.id=?").bind(audit,business,request),
    db.prepare("SELECT id,kind,state,revision FROM commercial_requests WHERE business_id=? AND id=? AND "+witness).bind(business,request,audit,business,request)
  ]);
  if(results[3].results.length!==1)throw Error('request_unavailable_or_stale');
  return results[3].results[0];
}
// Quote acceptance is guest-authenticated and only accepts a persisted,
// unexpired offer. No offer generation or payment is implied.
export async function acceptQuote(db,request,secret,expected){
  requireId(request);revision(expected);
  if(typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret))throw Error('not_found');
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))),n=>n.toString(16).padStart(2,'0')).join('');
  // The event carries a random internal correlation marker. A single event
  // witnesses the state change; no raw tracking token is persisted.
  const marker=JSON.stringify({d1_command:randomId()});
  const results=await atomic(db,[
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,id,NULL,'accepted',?,unixepoch() FROM commercial_requests r WHERE id=? AND request_hash=? AND revision=? AND kind='quote' AND state='offered' AND json_extract(offer,'$.expires_at')>unixepoch() AND NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=r.business_id AND p.requests=0) AND NOT EXISTS(SELECT 1 FROM pcom_entitlements e WHERE e.business_id=r.business_id AND e.tier='display') AND "+GUARD).bind(marker,request,hash,expected),
    db.prepare("UPDATE commercial_requests SET state='accepted',revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND EXISTS(SELECT 1 FROM commercial_request_events e WHERE e.request_id=commercial_requests.id AND e.details=? AND e.state='accepted')").bind(request,expected,marker),
    db.prepare("SELECT id,kind,state,revision FROM commercial_requests WHERE id=? AND EXISTS(SELECT 1 FROM commercial_request_events e WHERE e.request_id=commercial_requests.id AND e.details=? AND e.state='accepted')").bind(request,marker)
  ]);
  if(results[2].results.length!==1)throw Error('quote_unavailable_or_stale');
  return results[2].results[0];
}


// SWEEP-01C: guest quotation counteroffer.
// The event and revision transition share one atomic D1 batch.
export async function counterQuote(db,request,secret,d){
  requireId(request);
  revision(d.expected_revision);

  if(typeof secret!=='string' ||
     !/^[a-f0-9]{64}$/.test(secret))
    throw Error('not_found');

  if(!Number.isSafeInteger(d.amount_minor) ||
     d.amount_minor<1 ||
     d.amount_minor>1000000000000 ||
     typeof d.currency!=='string' ||
     !/^[A-Z]{3}$/.test(d.currency) ||
     typeof d.terms!=='string' ||
     d.terms.length>1000)
    throw Error('invalid_counteroffer');

  const hash=Array.from(
    new Uint8Array(await crypto.subtle.digest(
      'SHA-256',new TextEncoder().encode(secret)
    )),
    n=>n.toString(16).padStart(2,'0')
  ).join('');

  const marker=JSON.stringify({
    d1_command:randomId(),
    counteroffer:{
      amount_minor:d.amount_minor,
      currency:d.currency,
      terms:d.terms
    }
  });

  const results=await atomic(db,[
    db.prepare(`
      INSERT INTO commercial_request_events(
        business_id,request_id,actor_id,
        state,details,created_at
      )
      SELECT business_id,id,NULL,
        'submitted',?,unixepoch()
      FROM commercial_requests r
      WHERE id=?
        AND request_hash=?
        AND revision=?
        AND kind='quote'
        AND state='offered'
        AND json_extract(offer,'$.expires_at')>unixepoch()
        AND json_extract(offer,'$.currency')=?
        AND NOT EXISTS(
          SELECT 1 FROM pcom_profiles p
          WHERE p.business_id=r.business_id
            AND p.requests=0
        )
        AND NOT EXISTS(
          SELECT 1 FROM pcom_entitlements e
          WHERE e.business_id=r.business_id
            AND e.tier='display'
        )
        AND ${FREE_REQUESTS('r.business_id')}
        AND ${GUARD}
    `).bind(
      marker,request,hash,
      d.expected_revision,d.currency
    ),

    db.prepare(`
      UPDATE commercial_requests
      SET state='submitted',
          offer=NULL,
          revision=revision+1,
          updated_at=unixepoch()
      WHERE id=?
        AND request_hash=?
        AND revision=?
        AND state='offered'
        AND EXISTS(
          SELECT 1 FROM commercial_request_events e
          WHERE e.business_id=commercial_requests.business_id
            AND e.request_id=commercial_requests.id
            AND e.details=?
            AND e.state='submitted'
        )
    `).bind(
      request,hash,d.expected_revision,marker
    ),

    db.prepare(`
      SELECT id,kind,state,revision
      FROM commercial_requests
      WHERE id=?
        AND request_hash=?
        AND revision=?
        AND state='submitted'
        AND EXISTS(
          SELECT 1 FROM commercial_request_events e
          WHERE e.business_id=commercial_requests.business_id
            AND e.request_id=commercial_requests.id
            AND e.details=?
        )
    `).bind(
      request,hash,d.expected_revision+1,marker
    )
  ]);

  if(results[2].results.length!==1)
    throw Error('quote_unavailable_or_stale');

  return results[2].results[0];
}
