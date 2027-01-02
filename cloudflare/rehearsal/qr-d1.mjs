// Stable QR destinations and scoped immutable publication reads. No arbitrary redirect.
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {FOLLOW_EXPIRES} from './followers-d1.mjs';
import {need,label} from './onboarding-d1.mjs';
const licence=b=>"EXISTS(SELECT 1 FROM licence_policy p WHERE p.id=1 AND (EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id="+b+" AND l.status='active' AND l.starts_at<=unixepoch() AND l.expires_at>unixepoch()) OR (p.strict=0 AND NOT EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id="+b+"))))";
export async function qrView(db,token,b,q=null,analytics=false){
 requireId(b);if(q)requireId(q);const h=await hashToken(token),scope="q.business_id=? "+(q?"AND q.id=? ":"")+"AND EXISTS("+AUTH+")",args=[b,...(q?[q]:[]),b,h];
 const r=await atomic(db,[db.prepare(AUTH).bind(b,h),db.prepare("SELECT q.* FROM qr_destinations q WHERE "+scope+" ORDER BY created_at,id LIMIT 500").bind(...args),...(analytics?[db.prepare("SELECT s.day,s.scans FROM qr_daily_scans s JOIN qr_destinations q ON q.business_id=s.business_id AND q.id=s.qr_id WHERE "+scope+" ORDER BY s.day DESC LIMIT 90").bind(...args)]:[])]);
 need(r[0].results.length===1);if(q)need(r[1].results.length===1);
 if(analytics){const items=r[2].results;return {items,total:items.reduce((s,x)=>s+x.scans,0),window:'latest 90 recorded UTC days'};}
 return q?r[1].results[0]:{items:r[1].results};
}
export async function createQR(db,token,b,d){
 requireId(b);requireId(d.catalogue_id);const kind=d.kind,br=d.branch_id??null,target=d.target_id??null,name=label(d.label),q=randomId(),a=randomId(),h=await hashToken(token);
 need(['business','branch','table','room','location','product','collection'].includes(kind),'invalid_qr');
 if(['branch','table','room','location'].includes(kind)){requireId(br);need(target===null,'invalid_context');}
 else if(['product','collection'].includes(kind)){requireId(target);need(br===null,'invalid_context');}
 else need(br===null&&target===null,'invalid_context');
 const r=await atomic(db,[
 db.prepare("INSERT INTO qr_destinations(id,business_id,catalogue_id,kind,branch_id,label,target_id,created_at) SELECT ?,c.business_id,c.id,?,?,?,?,unixepoch() FROM catalogues c WHERE c.business_id=? AND c.id=? AND c.status<>'archived' AND "+licence('c.business_id')+" AND EXISTS("+AUTH+") AND (? IS NULL OR EXISTS(SELECT 1 FROM branches WHERE business_id=c.business_id AND id=?)) AND (?<>'product' OR EXISTS(SELECT 1 FROM catalogue_entries WHERE business_id=c.business_id AND catalogue_id=c.id AND id=? AND kind='product')) AND (?<>'collection' OR EXISTS(SELECT 1 FROM catalogue_groups WHERE business_id=c.business_id AND catalogue_id=c.id AND id=? AND kind='collection')) AND (SELECT COUNT(*) FROM qr_destinations WHERE business_id=c.business_id)<COALESCE((SELECT CASE plan_id WHEN 'starter' THEN 10 WHEN 'growth' THEN 100 WHEN 'white_label' THEN 250 WHEN 'enterprise' THEN 500 ELSE 0 END FROM commercial_licences WHERE business_id=c.business_id),500)").bind(q,kind,br,name,target,b,d.catalogue_id,b,h,br,br,kind,target,kind,target),
 db.prepare("INSERT INTO identity_audit SELECT ?,q.business_id,a.user_id,'qr.create',q.id,unixepoch() FROM qr_destinations q JOIN ("+AUTH+") a WHERE q.business_id=? AND q.id=?").bind(a,b,h,b,q)
 ]);need(r[0].meta.changes===1,'qr_unavailable');return qrView(db,token,b,q);
}
export async function changeQR(db,token,b,q,d){
 requireId(b);requireId(q);need(['active','disabled','retired'].includes(d.status)&&Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=1,'invalid_status');
 const h=await hashToken(token),a=randomId(),r=await atomic(db,[
 db.prepare("UPDATE qr_destinations AS q SET status=?,revision=revision+1 WHERE q.business_id=? AND q.id=? AND q.revision=? AND q.status<>'retired' AND EXISTS("+AUTH+") AND (?<>'active' OR "+licence('q.business_id')+") RETURNING id").bind(d.status,b,q,d.expected_revision,b,h,d.status),
 db.prepare("INSERT INTO identity_audit SELECT ?,?,a.user_id,'qr.status',?,unixepoch() FROM ("+AUTH+") a WHERE changes()=1").bind(a,b,q,b,h)
 ]);need(r[0].results.length===1,'qr_unavailable');return qrView(db,token,b,q);
}
export async function resolveQR(db,q,count=false){
 requireId(q);
 const source=" FROM qr_destinations q JOIN catalogues c ON c.business_id=q.business_id AND c.id=q.catalogue_id JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version LEFT JOIN branches br ON br.business_id=q.business_id AND br.id=q.branch_id WHERE q.id=? AND q.status='active' AND c.status='published' AND NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=q.business_id AND p.publication=0) AND "+GUARD+" AND CASE WHEN q.kind='product' THEN EXISTS(SELECT 1 FROM json_each(v.snapshot,'$.entries') e WHERE json_extract(e.value,'$.id')=q.target_id AND json_extract(e.value,'$.kind')='product') WHEN q.kind='collection' THEN EXISTS(SELECT 1 FROM json_each(v.snapshot,'$.groups') g WHERE json_extract(g.value,'$.id')=q.target_id AND json_extract(g.value,'$.kind')='collection') WHEN q.branch_id IS NOT NULL THEN br.id IS NOT NULL ELSE 1 END";
 const r=await atomic(db,[db.prepare("SELECT q.kind,q.target_id,q.label,br.name branch_name,v.snapshot,v.version"+source).bind(q),...(count?[db.prepare("INSERT INTO qr_daily_scans SELECT q.business_id,q.id,date('now'),1"+source+" ON CONFLICT(business_id,qr_id,day) DO UPDATE SET scans=scans+1").bind(q)]:[])]);
 const a=r[0].results[0];need(a);const s={...JSON.parse(a.snapshot),version:a.version,qr_kind:a.kind};
 if(a.kind==='product'){s.entries=s.entries.filter(e=>e.id===a.target_id&&e.kind==='product');s.groups=s.groups.filter(g=>g.kind==='category');s.collection_entries=[];}
 if(a.kind==='collection'){s.collection_entries=s.collection_entries.filter(x=>x.collection_id===a.target_id);const ids=new Set(s.collection_entries.map(x=>x.entry_id));s.entries=s.entries.filter(e=>ids.has(e.id));s.groups=s.groups.filter(g=>g.kind==='category'||g.id===a.target_id);}
 if(a.branch_name)s.qr_context=a.branch_name+' / '+a.label;
 return s;
}

// Table-code ordering (provisional). A table code may start an order only when ALL hold: the owner switched it on in the published design
// (snapshot business_link.table_ordering), the code is an active table code with a branch, the business's bound personal storefront is published
// and its profile publication is on. The code is a public hint: it proves neither presence at the table nor identity, and it grants no authority.
export async function tableOrderContext(db,q){
 requireId(q);
 const r=await db.prepare("SELECT q.id,q.business_id,q.catalogue_id,q.branch_id,q.label,br.name branch_name,v.snapshot FROM qr_destinations q JOIN catalogues c ON c.business_id=q.business_id AND c.id=q.catalogue_id JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version JOIN pcom_storefronts s ON s.business_id=q.business_id AND s.catalogue_id=q.catalogue_id JOIN branches br ON br.business_id=q.business_id AND br.id=q.branch_id WHERE q.id=? AND q.kind='table' AND q.status='active' AND c.status='published' AND EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=q.business_id AND p.publication=1) AND "+GUARD).bind(q).first();
 need(r,'not_found');
 need(JSON.parse(r.snapshot).storefront?.business_link?.table_ordering===true,'table_ordering_disabled');
 return {qr:r.id,business_id:r.business_id,catalogue_id:r.catalogue_id,branch_id:r.branch_id,context:r.branch_name+' / '+r.label};
}

// Existing aggregate scan and submitted-order records only. No tracking cookies, identifiers,
// new events, referral inference or conversion ratio. UTC seven-day window including today.
export async function businessLinkInsights(db,token,business){
 requireId(business);const h=await hashToken(token),r=await atomic(db,[
   db.prepare(AUTH).bind(business,h),
   db.prepare("SELECT COALESCE(SUM(scans),0) AS requests FROM qr_daily_scans WHERE business_id=? AND day>=date('now','-6 days') AND day<=date('now') AND EXISTS("+AUTH+")").bind(business,business,h),
   db.prepare("SELECT COUNT(*) AS followers FROM business_followers WHERE business_id=? AND "+FOLLOW_EXPIRES+">unixepoch() AND EXISTS("+AUTH+")").bind(business,business,h),
   db.prepare("SELECT COUNT(*) AS submitted FROM commerce_orders WHERE business_id=? AND created_at>=unixepoch(date('now','-6 days')) AND created_at<unixepoch(date('now','+1 day')) AND EXISTS("+AUTH+")").bind(business,business,h)
 ]);
 need(r[0].results.length===1);
 return {window:'7 UTC calendar days including today',qr_requests:Number(r[1].results[0].requests),orders_submitted:Number(r[3].results[0].submitted),followers:Number(r[2].results[0].followers)};
}
