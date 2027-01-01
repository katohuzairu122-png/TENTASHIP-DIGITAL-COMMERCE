// TCDC-CUSTOMER-ORDER-R02F: owner-configurable cap on OPEN orders per business (migration 0051).
// The cap itself is enforced by the trigger `commerce_orders_open_cap` inside the order-insert transaction, so parallel submissions cannot exceed it.
// This module only reads and changes the configured value: owner-only, revision-checked, audited. The default (100) is a proposed value pending Owner review.
import {AUTH,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
const need=(ok,code)=>{if(!ok)throw Error(code);};
const OWNER=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'");
export const OPEN_STATES=Object.freeze(['submitted','accepted','in_progress','ready']);
async function read(db,business,h){
  const r=await db.prepare("SELECT COALESCE(l.open_limit,d.default_open_limit) open_limit,COALESCE(l.revision,0) revision,l.business_id IS NOT NULL customised,(SELECT COUNT(*) FROM commerce_orders o WHERE o.business_id=? AND o.state IN ('submitted','accepted','in_progress','ready')) open_now,d.default_open_limit FROM order_limit_default d LEFT JOIN order_limits l ON l.business_id=? WHERE d.id=1 AND EXISTS("+OWNER+")").bind(business,business,business,h).first();
  need(r,'not_found');return {open_limit:r.open_limit,revision:r.revision,customised:!!r.customised,open_now:r.open_now,default_open_limit:r.default_open_limit};
}
export async function getOrderLimit(db,token,business){requireId(business);return read(db,business,await hashToken(token));}
export async function putOrderLimit(db,token,business,d){
  requireId(business);
  need(Number.isSafeInteger(d.open_limit)&&d.open_limit>=1&&d.open_limit<=1000,'invalid_order_limit');
  need(Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=0,'invalid_revision');
  const h=await hashToken(token),cur=await read(db,business,h);need(cur.revision===d.expected_revision,'order_limit_stale');
  const a=randomId(),w="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=?)";
  const r=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,?,m.user_id,'orders.limit.set',?,unixepoch() FROM ("+OWNER+") m").bind(a,business,business,business,h),
    db.prepare("INSERT INTO order_limits SELECT ?,?,1,m.user_id,unixepoch() FROM ("+OWNER+") m WHERE "+w+" AND NOT EXISTS(SELECT 1 FROM order_limits WHERE business_id=?) AND ?=0").bind(business,d.open_limit,business,h,a,business,business,d.expected_revision),
    db.prepare("UPDATE order_limits SET open_limit=?,revision=revision+1,updated_by=(SELECT actor_id FROM identity_audit WHERE id=?),updated_at=unixepoch() WHERE business_id=? AND revision=? AND "+w).bind(d.open_limit,a,business,d.expected_revision,a,business)
  ]);
  const after=await read(db,business,h);
  need(after.open_limit===d.open_limit&&after.revision===d.expected_revision+1,'order_limit_stale');
  return after;
}
