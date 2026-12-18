// Owner/manager stock authoring on the existing inventory ledger.
import {AUTH,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {need,label} from './onboarding-d1.mjs';
const num=x=>Number.isSafeInteger(x)&&x>=0&&x<=1e9;
const held="COALESCE((SELECT SUM(h.quantity) FROM inventory_reservations h WHERE h.business_id=s.business_id AND h.branch_id=s.branch_id AND h.item_id=s.item_id AND h.state='held' AND h.expires_at>unixepoch()),0)";
export async function stockView(db,token,b,branch,i=null){
 for(const x of [b,branch,...(i?[i]:[])])requireId(x);const h=await hashToken(token),r=await atomic(db,[
  db.prepare("SELECT timezone FROM branches WHERE business_id=? AND id=? AND EXISTS("+AUTH+")").bind(b,branch,b,h),
  db.prepare("SELECT s.*,i.catalogue_id,i.entry_id,i.variant_key,"+held+" reserved FROM inventory_stock s JOIN inventory_items i ON i.business_id=s.business_id AND i.id=s.item_id WHERE s.business_id=? AND s.branch_id=? "+(i?"AND s.item_id=? ":"")+"AND EXISTS("+AUTH+") ORDER BY s.item_id LIMIT 101").bind(b,branch,...(i?[i]:[]),b,h)
 ]);need(r[0].results.length===1);const zone=r[0].results[0].timezone;
 const items=r[1].results.slice(0,100).map(x=>{const schedule=JSON.parse(x.schedule),available=x.on_hand-x.reserved;let open=schedule===null;
 if(schedule!==null){const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:zone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(p=>[p.type,p.value])),day=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].indexOf(parts.weekday),minute=Number(parts.hour)*60+Number(parts.minute);open=schedule.some(w=>w.weekday===day&&w.start_minute<=minute&&w.end_minute>minute);}
 return {...x,schedule,available,schedule_open:open,low_stock:available<=x.threshold};});
 if(i){need(items.length===1);return items[0];}return {items,truncated:r[1].results.length>100};
}
export async function initializeStock(db,token,b,branch,d){
 for(const x of [b,branch,d.catalogue_id,d.entry_id])requireId(x);
 need((d.variant_sku??'')===''&&d.schedule==null&&num(d.on_hand??0)&&num(d.threshold??0),'unsupported_stock_configuration');
 const h=await hashToken(token),id=randomId(),n=d.on_hand??0,th=d.threshold??0,a=randomId(),k=d.catalogue_id,e=d.entry_id;
 const live="e.business_id=? AND e.catalogue_id=? AND e.id=? AND e.kind='product' AND c.status<>'archived' AND COALESCE(json_array_length(d.details,'$.variants'),0)=0 AND json_extract(d.details,'$.production') IS NULL AND EXISTS(SELECT 1 FROM branches WHERE business_id=e.business_id AND id=?) AND EXISTS("+AUTH+")";
 const from=" FROM catalogue_entries e JOIN catalogues c ON c.business_id=e.business_id AND c.id=e.catalogue_id LEFT JOIN product_details d ON d.business_id=e.business_id AND d.catalogue_id=e.catalogue_id AND d.entry_id=e.id ";
 const args=[b,k,e,branch,b,h];
 const r=await atomic(db,[
  db.prepare("INSERT INTO inventory_items SELECT ?,e.business_id,e.catalogue_id,e.id,'','{}'"+from+"WHERE "+live+" AND (SELECT COUNT(*) FROM inventory_stock WHERE business_id=e.business_id AND branch_id=?)<10000 ON CONFLICT(business_id,catalogue_id,entry_id,variant_key) DO NOTHING").bind(id,...args,branch),
  db.prepare("INSERT INTO identity_audit SELECT ?,i.business_id,a.user_id,'inventory.initialize',i.id,unixepoch() FROM inventory_items i JOIN catalogue_entries e ON e.business_id=i.business_id AND e.catalogue_id=i.catalogue_id AND e.id=i.entry_id JOIN catalogues c ON c.business_id=e.business_id AND c.id=e.catalogue_id LEFT JOIN product_details d ON d.business_id=e.business_id AND d.catalogue_id=e.catalogue_id AND d.entry_id=e.id JOIN ("+AUTH+") a WHERE "+live+" AND i.variant_key='' AND i.variant_options='{}' AND NOT EXISTS(SELECT 1 FROM inventory_stock s WHERE s.business_id=i.business_id AND s.branch_id=? AND s.item_id=i.id) AND (SELECT COUNT(*) FROM inventory_stock WHERE business_id=i.business_id AND branch_id=?)<10000").bind(a,b,h,...args,branch,branch),
  db.prepare("INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand,threshold) SELECT business_id,?,target_id,?,? FROM identity_audit WHERE id=? AND business_id=?").bind(branch,n,th,a,b),
  db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) SELECT business_id,?,target_id,actor_id,'initialize',?,?,NULL,'initial count',created_at FROM identity_audit WHERE id=? AND business_id=?").bind(branch,n,n,a,b),
  db.prepare("SELECT target_id FROM identity_audit WHERE id=? AND business_id=?").bind(a,b)
 ]);need(r[4].results.length===1,'stock_unavailable');return stockView(db,token,b,branch,r[4].results[0].target_id);
}
export async function reconcileStock(db,token,b,branch,i,d){
 for(const x of [b,branch,i])requireId(x);
 need(Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=1&&(d.on_hand===undefined||num(d.on_hand))&&(d.threshold===undefined||num(d.threshold))&&!Object.hasOwn(d,'schedule'),'unsupported_stock_configuration');
 const reason=label(d.reason,200),h=await hashToken(token),a=randomId(),w="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)";
 const r=await atomic(db,[
  db.prepare("INSERT INTO identity_audit SELECT ?,s.business_id,a.user_id,'inventory.reconcile',s.item_id,unixepoch() FROM inventory_stock s JOIN ("+AUTH+") a WHERE s.business_id=? AND s.branch_id=? AND s.item_id=? AND s.revision=? AND COALESCE(?,s.on_hand)>="+held+" AND NOT EXISTS(SELECT 1 FROM inventory_reservations h WHERE h.business_id=s.business_id AND h.branch_id=s.branch_id AND h.item_id=s.item_id AND h.state='held' AND h.expires_at<=unixepoch())").bind(a,b,h,b,branch,i,d.expected_revision,d.on_hand??null),
  db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) SELECT s.business_id,s.branch_id,s.item_id,a.actor_id,'reconcile',COALESCE(?,s.on_hand)-s.on_hand,COALESCE(?,s.on_hand),NULL,?,a.created_at FROM inventory_stock s JOIN identity_audit a ON a.business_id=s.business_id AND a.target_id=s.item_id WHERE a.id=? AND s.business_id=? AND s.branch_id=? AND s.item_id=?").bind(d.on_hand??null,d.on_hand??null,reason,a,b,branch,i),
  db.prepare("UPDATE inventory_stock SET on_hand=COALESCE(?,on_hand),threshold=COALESCE(?,threshold),revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=? AND "+w).bind(d.on_hand??null,d.threshold??null,b,branch,i,a,b,i)
 ]);need(r[2].meta.changes===1,'stock_unavailable');return stockView(db,token,b,branch,i);
}
