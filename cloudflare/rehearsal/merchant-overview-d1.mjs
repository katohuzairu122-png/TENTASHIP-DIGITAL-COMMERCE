import {AUTH,atomic,hashToken,requireId} from './commercial-d1.mjs';
import {need} from './onboarding-d1.mjs';
export async function overview(db,token,b){
 requireId(b);const h=await hashToken(token),queries=[
 "SELECT b.name,m.role FROM businesses b JOIN memberships m ON m.business_id=b.id WHERE b.id=? AND m.user_id IN ("+AUTH+")",
 "SELECT COUNT(*) n,COALESCE(SUM(status='published'),0) published FROM catalogues WHERE business_id=? AND EXISTS("+AUTH+")",
 "SELECT COUNT(*) n FROM branches WHERE business_id=? AND EXISTS("+AUTH+")",
 "SELECT COUNT(*) n FROM memberships WHERE business_id=? AND EXISTS("+AUTH+")",
 "SELECT state,COUNT(*) n FROM commerce_orders WHERE business_id=? AND EXISTS("+AUTH+") GROUP BY state",
 "SELECT state,COUNT(*) n FROM commercial_requests WHERE business_id=? AND EXISTS("+AUTH+") GROUP BY state",
 "SELECT COUNT(*) tracked,COALESCE(SUM(s.on_hand-COALESCE((SELECT SUM(h.quantity) FROM inventory_reservations h WHERE h.business_id=s.business_id AND h.branch_id=s.branch_id AND h.item_id=s.item_id AND h.state='held' AND h.expires_at>unixepoch()),0)<=s.threshold),0) low_stock FROM inventory_stock s WHERE s.business_id=? AND EXISTS("+AUTH+")",
 "SELECT currency,event_kind,COUNT(*) event_count FROM order_finance_events WHERE business_id=? AND EXISTS("+AUTH+") GROUP BY currency,event_kind"
 ];const r=(await atomic(db,queries.map(q=>db.prepare(q).bind(b,b,h)))).map(x=>x.results);need(r[0].length===1);
 const states=x=>Object.fromEntries(x.map(v=>[v.state,v.n])),orders=states(r[4]),requests=states(r[5]),inventory=r[6][0];
 return {business_id:b,...r[0][0],generated_at:Math.floor(Date.now()/1000),catalogues:r[1][0].n,published_catalogues:r[1][0].published,branches:r[2][0].n,memberships:r[3][0].n,orders,requests,inventory,finance_event_counts:r[7],attention:{new_orders:orders.submitted??0,new_requests:requests.submitted??0,low_stock:inventory.low_stock},notification_mode:'manual_refresh_only',live_payments:false};
}
