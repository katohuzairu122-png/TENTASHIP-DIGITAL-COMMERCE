// TCDC-UAT-02 publication governance. Administrative review applies only to (1) the first business publication, (2) the first complete menu
// publication and (3) a change of approved business category. Product, price, stock and routine menu updates stay merchant-controlled.
// Reuses the PCOM profile flags, publication snapshots, platform audit and named-MFA scopes; no parallel authorization system.
import {createHash} from 'node:crypto';
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {need} from './onboarding-d1.mjs';
import {SNAPSHOT,LICENCE} from './catalogue-stock-d1.mjs';
import {namedGovernanceScope} from './institutional-mfa-d1.mjs';
import {entryRoom,mediaRoom,assertNotRestricted,refuse} from './capacity-d1.mjs';
import {renderMenuPage} from './menu-page-d1.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const OWNER=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'");
const ACTIVITIES=['products','services','mixed','quotations'];
const KINDS=['first_business','first_menu','category_change'];
const PROFILE_SNAPSHOT="json_object('business_id',business_id,'enrolled',json('true'),'revision',revision,'classification',json_object('legal_identity',legal_identity,'workspace',workspace,'operating_model',operating_model,'activity',activity,'country',country),'local_reviews',json_object('contact_review',json(CASE contact_review WHEN 1 THEN 'true' ELSE 'false' END),'identity_review',json(CASE identity_review WHEN 1 THEN 'true' ELSE 'false' END),'eligibility_review',json(CASE eligibility_review WHEN 1 THEN 'true' ELSE 'false' END)),'local_capabilities',json_object('publication',json(CASE publication WHEN 1 THEN 'true' ELSE 'false' END),'orders',json(CASE orders WHEN 1 THEN 'true' ELSE 'false' END),'appointments',json(CASE appointments WHEN 1 THEN 'true' ELSE 'false' END),'requests',json(CASE requests WHEN 1 THEN 'true' ELSE 'false' END)),'review_scope','synthetic_local_only','production_identity_verified',json('false'),'legal_eligibility_verified',json('false'),'payment_enabled',json('false'),'production_authorized',json('false'))";
const clean=(x,max)=>{need(typeof x==='string'&&x.trim()&&[...x.trim()].length<=max&&!/[\x00-\x1f\ud800-\udfff]/u.test(x),'invalid_review_request');return x.trim();};
const publicReview=r=>({id:r.id,kind:r.kind,status:r.status,revision:r.revision,catalogue_id:r.catalogue_id??null,requested_activity:r.requested_activity??null,created_at:r.created_at,decided_at:r.decided_at??null,decision_reason:r.decision_reason??null});

// Status derivation shared by the account list, the business panel and the guard tests.
export function publicationState(p,a,reviews,live){
  const latest=k=>reviews.find(r=>r.kind===k)??null;
  const fb=latest('first_business'),fm=latest('first_menu'),cc=latest('category_change');
  const state=r=>r?r.status:'not_submitted';
  const business=p.publication===1?'approved':a?.business_approved===1?'suspended':state(fb);
  const menu=!a?(p.publication===1?'not_required':'locked'):a.menu_approved===1?'approved':p.publication!==1?'locked':state(fm);
  const category=cc?.status==='pending'?'pending':cc?.status==='corrections'||cc?.status==='rejected'?cc.status:'effective';
  const any=reviews.find(r=>r.status==='pending');
  const headline=any?'under_review':business==='suspended'?'suspended':(['corrections','rejected'].includes(business)||menu==='corrections'||menu==='rejected')?'corrections':live?'published':'draft';
  return {headline,business,menu,category,
    can_publish:p.publication===1&&(menu==='approved'||menu==='not_required'),
    can_submit:{first_business:p.publication!==1&&!a?.business_approved&&!any,first_menu:p.publication===1&&a?.menu_gate===1&&a?.menu_approved===0&&!reviews.some(r=>r.kind==='first_menu'&&r.status==='pending'),category_change:p.publication===1&&!reviews.some(r=>r.kind==='category_change'&&r.status==='pending')}};
}
async function load(db,ids){
  if(!ids.length)return new Map();
  const q=ids.map(()=>'?').join(',');
  const [p,a,r,l]=await atomic(db,[
    db.prepare("SELECT p.business_id,p.publication,p.activity,p.revision,COALESCE(v.status,'not_verified') verification_status FROM pcom_profiles p LEFT JOIN business_verification v ON v.business_id=p.business_id WHERE p.business_id IN ("+q+")").bind(...ids),
    db.prepare("SELECT * FROM publication_approvals WHERE business_id IN ("+q+")").bind(...ids),
    db.prepare("SELECT * FROM publication_reviews WHERE business_id IN ("+q+") ORDER BY created_at DESC,rowid DESC LIMIT 500").bind(...ids),
    db.prepare("SELECT DISTINCT business_id FROM catalogues WHERE status='published' AND business_id IN ("+q+")").bind(...ids)
  ]);
  const live=new Set(l.results.map(x=>x.business_id));
  return new Map(p.results.map(x=>{const a1=a.results.find(y=>y.business_id===x.business_id)??null,rs=r.results.filter(y=>y.business_id===x.business_id);return [x.business_id,{p:x,a:a1,rs,state:publicationState(x,a1,rs,live.has(x.business_id))}];}));
}
// Account list: adds a merchant-visible status chip without changing the authoritative profile payload.
export async function annotateProfiles(db,list){
  const m=await load(db,list.items.map(i=>i.id));
  return {items:list.items.map(i=>({...i,publication_status:m.get(i.id)?.state.headline??'draft',verification_status:m.get(i.id)?.p.verification_status??'not_verified',business_review_status:m.get(i.id)?.state.business??'not_submitted'}))};
}
export async function publicationStatus(db,token,business){
  requireId(business);const h=await hashToken(token);
  const ok=await db.prepare("SELECT 1 ok WHERE EXISTS("+AUTH+")").bind(business,h).first();need(ok,'review_unavailable');
  const x=(await load(db,[business])).get(business);need(x,'review_unavailable');
  return {business_id:business,activity:x.p.activity,profile_revision:x.p.revision,verification_status:x.p.verification_status,...x.state,reviews:x.rs.slice(0,20).map(publicReview),
    notes:{scope:'Only the first business publication, the first complete menu and a change of business category are reviewed. Products, prices, stock and menu updates are not.',local_review:'synthetic_local_only'}};
}
export async function submitReview(db,token,business,d){
  requireId(business);need(d&&KINDS.includes(d.kind)&&typeof d.request_key==='string'&&/^[a-f0-9]{32,64}$/.test(d.request_key),'invalid_review_request');
  const h=await hashToken(token),x=(await load(db,[business])).get(business);
  const own=await db.prepare("SELECT s.user_id,b.name FROM ("+OWNER+") s JOIN businesses b ON b.id=?").bind(business,h,business).first();
  need(own&&x,'review_unavailable');
  const hash=sha(JSON.stringify(['review',business,d.kind,d.catalogue_id??null,d.requested_activity??null,d.request_key]));
  const old=await db.prepare("SELECT * FROM publication_reviews WHERE request_hash=? AND business_id=?").bind(hash,business).first();
  if(old)return {...publicReview(old),created:false};
  const {p,a}=x;let catalogue=null,cat=null,requested=null,snap;
  if(d.kind==='first_business'){
    need(p.publication!==1&&!a?.business_approved,'review_not_required');
    snap={business_name:own.name,activity:p.activity};
  }else if(d.kind==='first_menu'){
    need(p.publication===1&&a?.menu_gate===1&&a?.menu_approved===0,'review_not_required');requireId(d.catalogue_id);
    const row=await db.prepare("SELECT c.id,c.revision,"+SNAPSHOT+" snap FROM catalogues c JOIN ("+AUTH+") u WHERE c.business_id=? AND c.id=? AND c.status<>'archived'").bind(business,h,business,d.catalogue_id).first();
    need(row,'review_unavailable');const s=JSON.parse(row.snap);need(s.entries.length>=1,'menu_incomplete');
    catalogue=row.id;cat=row.revision;snap={business_name:own.name,menu:s};
  }else{
    need(p.publication===1,'business_review_first');need(ACTIVITIES.includes(d.requested_activity)&&d.requested_activity!==p.activity,'invalid_review_request');
    requested=d.requested_activity;
    const e=await db.prepare("SELECT e.kind,COUNT(*) n FROM catalogue_entries e WHERE e.business_id=? AND NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id) GROUP BY e.kind").bind(business).all();
    snap={business_name:own.name,from_activity:p.activity,to_activity:requested,active_entries:Object.fromEntries(e.results.map(r=>[r.kind,r.n]))};
  }
  const doc=JSON.stringify(snap);need(doc.length<=200000,'invalid_review_request');
  const id=randomId(),audit=randomId();
  try{
    const r=await atomic(db,[
      db.prepare("INSERT INTO publication_reviews(id,business_id,kind,status,catalogue_id,requested_activity,profile_revision,catalogue_revision,snapshot,snapshot_sha256,revision,request_hash,submitted_by,created_at) SELECT ?,p.business_id,?,'pending',?,?,p.revision,?,?,?,1,?,m.user_id,unixepoch() FROM pcom_profiles p JOIN ("+OWNER+") m WHERE p.business_id=? AND p.revision=? AND "+GUARD+(catalogue?" AND EXISTS(SELECT 1 FROM catalogues c WHERE c.business_id=p.business_id AND c.id=? AND c.revision=?)":"")).bind(id,d.kind,catalogue,requested,cat,doc,sha(doc),hash,business,h,business,p.revision,...(catalogue?[catalogue,cat]:[])),
      db.prepare("INSERT INTO publication_review_events(review_id,business_id,action,actor_kind,actor_id,reason,created_at) SELECT id,business_id,'submitted','merchant',submitted_by,'Submitted for review',unixepoch() FROM publication_reviews WHERE id=? AND changes()=1").bind(id),
      db.prepare("INSERT INTO identity_audit SELECT ?,r.business_id,r.submitted_by,'publication.review.submit',r.id,unixepoch() FROM publication_reviews r WHERE r.id=? AND changes()=1").bind(audit,id),
      db.prepare("SELECT * FROM publication_reviews WHERE id=? AND business_id=?").bind(id,business)
    ]);
    need(r[3].results.length===1,'review_stale');return {...publicReview(r[3].results[0]),created:true};
  }catch(e){if(/UNIQUE/i.test(String(e?.message)))throw Error('review_already_pending');throw e;}
}

// Entry lifecycle. Withdrawn/archived entries leave every new snapshot and block orders immediately; rows, stock and history stay intact.
export async function setEntryState(db,token,b,k,e,d){
  for(const v of [b,k,e])requireId(v);need(d&&['active','withdrawn','archived'].includes(d.state)&&Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=1,'invalid_revision');
  const h=await hashToken(token),audit=randomId(),w="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=?)",removal=d.state!=='active',room=entryRoom(db);
  const r=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,a.user_id,?,e.id,unixepoch() FROM catalogues c JOIN catalogue_entries e ON e.business_id=c.business_id AND e.catalogue_id=c.id JOIN ("+AUTH+") a WHERE c.business_id=? AND c.id=? AND e.id=? AND c.revision=? AND c.status<>'archived'"+(removal?"":" AND "+LICENCE)+(d.state==='archived'?"":" AND (NOT EXISTS(SELECT 1 FROM entry_lifecycle z WHERE z.business_id=e.business_id AND z.catalogue_id=e.catalogue_id AND z.entry_id=e.id AND z.state='archived') OR "+room.sql+")")).bind(audit,'catalogue.entry.'+d.state,b,h,b,k,e,d.expected_revision,...(d.state==='archived'?[]:room.args)),
    db.prepare("DELETE FROM entry_lifecycle WHERE business_id=? AND catalogue_id=? AND entry_id=? AND "+w).bind(b,k,e,audit,b),
    db.prepare("INSERT INTO entry_lifecycle SELECT ?,?,?,?,a.actor_id,unixepoch() FROM identity_audit a WHERE a.id=? AND a.business_id=? AND ?<>'active'").bind(b,k,e,d.state==='active'?'withdrawn':d.state,audit,b,d.state),
    db.prepare("INSERT INTO entry_lifecycle_events(business_id,catalogue_id,entry_id,state,actor_id,cause,created_at) SELECT ?,?,?,?,a.actor_id,'merchant',unixepoch() FROM identity_audit a WHERE a.id=? AND a.business_id=?").bind(b,k,e,d.state,audit,b),
    // Removing an entry also removes it from the live menu at once, derived from the current published snapshot so unrelated draft edits stay private.
    db.prepare("INSERT INTO catalogue_versions SELECT c.business_id,c.id,(SELECT MAX(version)+1 FROM catalogue_versions v WHERE v.business_id=c.business_id AND v.catalogue_id=c.id),json_set(v.snapshot,'$.entries',json((SELECT COALESCE(json_group_array(json(j.value)),'[]') FROM json_each(v.snapshot,'$.entries') j WHERE json_extract(j.value,'$.id')<>?)),'$.collection_entries',json((SELECT COALESCE(json_group_array(json(j.value)),'[]') FROM json_each(v.snapshot,'$.collection_entries') j WHERE json_extract(j.value,'$.entry_id')<>?))),unixepoch(),a.actor_id FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version JOIN identity_audit a ON a.id=? AND a.business_id=c.business_id WHERE c.business_id=? AND c.id=? AND c.status='published' AND c.revision=? AND ?=1 AND EXISTS(SELECT 1 FROM json_each(v.snapshot,'$.entries') j WHERE json_extract(j.value,'$.id')=?)").bind(e,e,audit,b,k,d.expected_revision,+removal,e),
    db.prepare("UPDATE catalogues SET revision=revision+1,public_version=CASE WHEN status='published' AND ?=1 THEN (SELECT MAX(version) FROM catalogue_versions v WHERE v.business_id=catalogues.business_id AND v.catalogue_id=catalogues.id) ELSE public_version END WHERE business_id=? AND id=? AND revision=? AND "+w).bind(+removal,b,k,d.expected_revision,audit,b),
    db.prepare("SELECT c.id,c.revision,c.status,c.public_version,COALESCE((SELECT state FROM entry_lifecycle WHERE business_id=c.business_id AND catalogue_id=c.id AND entry_id=?),'active') state FROM catalogues c WHERE c.business_id=? AND c.id=? AND "+w).bind(e,b,k,audit,b)
  ]);
  if(r[6].results.length!==1&&d.state!=='archived'){
    const was=await db.prepare("SELECT 1 x FROM entry_lifecycle WHERE business_id=? AND catalogue_id=? AND entry_id=? AND state='archived'").bind(b,k,e).first();
    if(was){try{await assertNotRestricted(db,'entries');}catch(err){if(err.message==='capacity_restricted')await refuse(db,'entries');throw err;}}
  }
  need(r[6].results.length===1,'catalogue_unavailable');return {entry_id:e,...r[6].results[0]};
}

// Duplicate copies the product document and its pictures only: never stock, reservations, orders or price history.
export async function duplicateEntry(db,token,b,k,e,d){
  for(const v of [b,k,e])requireId(v);need(d&&Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=1,'invalid_revision');
  const h=await hashToken(token);
  const src=await db.prepare("SELECT e.kind,e.name,e.category_id,c.revision,det.details FROM catalogue_entries e JOIN catalogues c ON c.business_id=e.business_id AND c.id=e.catalogue_id LEFT JOIN product_details det ON det.business_id=e.business_id AND det.catalogue_id=e.catalogue_id AND det.entry_id=e.id WHERE e.business_id=? AND e.catalogue_id=? AND e.id=? AND c.status<>'archived' AND EXISTS("+AUTH+")").bind(b,k,e,b,h).first();
  need(src&&src.revision===d.expected_revision,'catalogue_unavailable');
  const details=src.details?JSON.parse(src.details):null,map=new Map();
  if(details?.media){const copy=u=>{const id=randomId();map.set(u.slice(7),id);return '/media/'+id;};details.media=details.media.map(m=>({...m,url:copy(m.url),...(m.thumb?{thumb:copy(m.thumb)}:{})}));}
  const name=[...('Copy of '+src.name)].slice(0,100).join(''),id=randomId(),audit=randomId(),w="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=?)";
  const eroom=entryRoom(db),mroom=mediaRoom(db,"SELECT COALESCE(SUM(CASE WHEN length(png)=1 THEN 0 ELSE length(png) END),0)+COALESCE((SELECT SUM(r.size_bytes) FROM product_media_r2 r JOIN product_media_objects x ON x.id=r.id WHERE x.business_id=c.business_id AND x.catalogue_id=c.id AND x.entry_id='"+e+"'),0) FROM product_media_objects WHERE business_id=c.business_id AND catalogue_id=c.id AND entry_id='"+e+"'");
  const r=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,a.user_id,'catalogue.entry.duplicate',?,unixepoch() FROM catalogues c JOIN ("+AUTH+") a WHERE c.business_id=? AND c.id=? AND c.revision=? AND c.status<>'archived' AND "+LICENCE+" AND (SELECT COUNT(*) FROM catalogue_entries WHERE business_id=c.business_id AND catalogue_id=c.id)<500 AND (SELECT COUNT(*) FROM product_media_objects WHERE business_id=c.business_id AND catalogue_id=c.id)+?<=2000 AND "+eroom.sql+" AND "+mroom.sql).bind(audit,id,b,h,b,k,d.expected_revision,map.size,...eroom.args,...mroom.args),
    db.prepare("INSERT INTO catalogue_entries SELECT ?,business_id,catalogue_id,kind,?,category_id FROM catalogue_entries WHERE business_id=? AND catalogue_id=? AND id=? AND "+w).bind(id,name,b,k,e,audit,b),
    ...[...map].map(([oldId,newId])=>db.prepare("INSERT INTO product_media_objects SELECT ?,business_id,catalogue_id,?,png,width,height,sha256,unixepoch() FROM product_media_objects WHERE business_id=? AND catalogue_id=? AND entry_id=? AND id=? AND "+w).bind(newId,id,b,k,e,oldId,audit,b)),
    // R03B: R2-canonical pictures are duplicated by reference (content-addressed, immutable object shared; deletion checks remaining references).
    ...[...map].map(([oldId,newId])=>db.prepare("INSERT INTO product_media_r2 SELECT ?,business_id,r2_key,size_bytes,unixepoch() FROM product_media_r2 WHERE id=? AND business_id=? AND "+w).bind(newId,oldId,b,audit,b)),
    ...(details?[db.prepare("INSERT INTO product_details SELECT ?,?,?,? WHERE "+w).bind(b,k,id,JSON.stringify(details),audit,b)]:[]),
    db.prepare("UPDATE catalogues SET revision=revision+1 WHERE business_id=? AND id=? AND "+w).bind(b,k,audit,b),
    db.prepare("SELECT e.id,e.kind,e.name,e.category_id,c.revision FROM catalogue_entries e JOIN catalogues c ON c.business_id=e.business_id AND c.id=e.catalogue_id WHERE e.business_id=? AND e.id=? AND "+w).bind(b,id,audit,b)
  ]);
  const row=r.at(-1).results[0];if(!row){const srcBytes=await db.prepare("SELECT COALESCE(SUM(CASE WHEN length(png)=1 THEN 0 ELSE length(png) END),0)+COALESCE((SELECT SUM(r.size_bytes) FROM product_media_r2 r JOIN product_media_objects x ON x.id=r.id WHERE x.business_id=? AND x.catalogue_id=? AND x.entry_id=?),0) n FROM product_media_objects WHERE business_id=? AND catalogue_id=? AND entry_id=?").bind(b,k,e,b,k,e).first('n');for(const x of ['entries','media_bytes']){try{await assertNotRestricted(db,x,x==='media_bytes'?srcBytes:0);}catch(err){if(err.message==='capacity_restricted')await refuse(db,x);throw err;}}}need(row,'catalogue_unavailable');return {...row,pictures_copied:map.size};
}

// Draft previews use the real customer renderer over a snapshot-shaped draft. The HTML is fully escaped server output; scripts are never included.
export async function previewMenu(db,token,b,k,item=null){
  requireId(b);requireId(k);if(item)requireId(item);const h=await hashToken(token);
  const row=await db.prepare("SELECT c.id,c.revision,b.name business,"+SNAPSHOT+" snap FROM catalogues c JOIN businesses b ON b.id=c.business_id JOIN ("+AUTH+") u WHERE c.business_id=? AND c.id=? AND c.status<>'archived'").bind(b,h,b,k).first();
  need(row,'review_unavailable');const snap=JSON.parse(row.snap);snap.version='draft preview';
  if(item)need(snap.entries.some(x=>x.id===item),'review_unavailable');
  const html=renderMenuPage({snap:{...snap,entries:item?snap.entries.filter(x=>x.id===item):snap.entries},kind:'shop',id:b,item,businessName:row.business,contact:{whatsapp:false,location:null},profile:(await db.prepare('SELECT description,accent FROM business_profile_details WHERE business_id=?').bind(b).first())??undefined});
  return {html,entries:snap.entries.length,preview:true};
}

// ---- Tentaship administration (named-MFA operator; same scope as the existing PCOM review) ----
export async function listReviews(db,key,token,status=null){
  const s=await namedGovernanceScope(db,key,token,'pcom.write');
  const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare("SELECT r.*,b.name business_name FROM publication_reviews r JOIN businesses b ON b.id=r.business_id WHERE "+s.sql+" ORDER BY (r.status='pending') DESC,r.created_at DESC,r.rowid DESC LIMIT 100").bind(...s.args)]);
  need(r[0].results.length===1,'platform_forbidden');
  const items=r[1].results.map(x=>({...publicReview(x),business_id:x.business_id,business_name:x.business_name,profile_revision:x.profile_revision}));
  return {counts:{pending:items.filter(x=>x.status==='pending').length,approved:items.filter(x=>x.status==='approved').length,corrections:items.filter(x=>x.status==='corrections'||x.status==='rejected').length},items};
}
export async function readReview(db,key,token,id){
  requireId(id);const s=await namedGovernanceScope(db,key,token,'pcom.write');
  const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare("SELECT r.*,b.name business_name,p.revision current_profile_revision FROM publication_reviews r JOIN businesses b ON b.id=r.business_id JOIN pcom_profiles p ON p.business_id=r.business_id WHERE r.id=? AND "+s.sql).bind(id,...s.args),db.prepare("SELECT action,actor_kind,reason,created_at FROM publication_review_events WHERE review_id=? AND "+s.sql+" ORDER BY seq").bind(id,...s.args)]);
  need(r[0].results.length===1,'platform_forbidden');const x=r[1].results[0];need(x,'not_found');
  return {...publicReview(x),business_id:x.business_id,business_name:x.business_name,profile_revision:x.profile_revision,profile_changed:x.status==='pending'&&['first_business','category_change'].includes(x.kind)&&x.current_profile_revision!==x.profile_revision,snapshot:JSON.parse(x.snapshot),snapshot_sha256:x.snapshot_sha256,events:r[2].results};
}
const DECISIONS={approve:'approved',corrections:'corrections',reject:'rejected'};
export async function decideReview(db,key,token,id,d){
  requireId(id);need(d&&DECISIONS[d.decision]&&Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=1,'invalid_review');
  const s=await namedGovernanceScope(db,key,token,'pcom.write'),reason=clean(d.reason,120),status=DECISIONS[d.decision],rev=d.expected_revision,t=randomId();
  const row=await db.prepare("SELECT * FROM publication_reviews WHERE id=?").bind(id).first();need(row,'not_found');
  const b=row.business_id,pr=row.profile_revision,approve=status==='approved';
  const decided="EXISTS(SELECT 1 FROM publication_reviews r WHERE r.id=? AND r.status='approved' AND r.revision=? AND r.decided_by=?)";
  const guard="CASE publication_reviews.kind WHEN 'first_business' THEN EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=publication_reviews.business_id AND p.revision=publication_reviews.profile_revision) WHEN 'first_menu' THEN EXISTS(SELECT 1 FROM publication_approvals a JOIN pcom_profiles p ON p.business_id=a.business_id WHERE a.business_id=publication_reviews.business_id AND a.business_approved=1 AND a.menu_gate=1 AND a.menu_approved=0 AND p.publication=1) AND EXISTS(SELECT 1 FROM catalogues c WHERE c.business_id=publication_reviews.business_id AND c.id=publication_reviews.catalogue_id AND c.status<>'archived') ELSE EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=publication_reviews.business_id AND p.revision=publication_reviews.profile_revision AND p.publication=1 AND p.activity=json_extract(publication_reviews.snapshot,'$.from_activity')) END";
  const w=[id,rev+1,s.actor],effects=[];
  const owner="(SELECT user_id FROM memberships WHERE business_id=? AND role='owner' ORDER BY user_id LIMIT 1)";
  if(approve&&row.kind==='first_business'){
    effects.push(
      db.prepare("UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,revision=revision+1 WHERE business_id=? AND revision=? AND "+decided).bind(b,pr,...w),
      db.prepare("INSERT INTO pcom_profile_events(business_id,revision,actor_kind,actor_id,action,reason,snapshot,created_at) SELECT business_id,revision,'operator',?,'review',?,"+PROFILE_SNAPSHOT+",unixepoch() FROM pcom_profiles WHERE business_id=? AND revision=? AND publication=1 AND "+decided+" AND NOT EXISTS(SELECT 1 FROM pcom_profile_events e WHERE e.business_id=pcom_profiles.business_id AND e.revision=pcom_profiles.revision)").bind(s.actor,reason,b,pr+1,...w),
      db.prepare("INSERT INTO publication_approvals SELECT p.business_id,1,1,0,p.activity,unixepoch() FROM pcom_profiles p WHERE p.business_id=? AND p.revision=? AND p.publication=1 AND "+decided+" ON CONFLICT(business_id) DO UPDATE SET business_approved=1,approved_activity=excluded.approved_activity,updated_at=excluded.updated_at").bind(b,pr+1,...w));
  }else if(approve&&row.kind==='first_menu'){
    effects.push(db.prepare("UPDATE publication_approvals SET menu_approved=1,updated_at=unixepoch() WHERE business_id=? AND business_approved=1 AND menu_gate=1 AND "+decided).bind(b,...w));
  }else if(approve){
    const to=row.requested_activity,from=JSON.parse(row.snapshot).from_activity,drop=to==='products'?'service':to==='services'?'product':null;
    effects.push(
      db.prepare("UPDATE pcom_profiles SET activity=?,appointments=CASE WHEN ?='products' THEN 0 ELSE appointments END,orders=CASE WHEN ? IN ('services','quotations') THEN 0 ELSE orders END,revision=revision+1 WHERE business_id=? AND revision=? AND activity=? AND publication=1 AND "+decided).bind(to,to,to,b,pr,from,...w),
      db.prepare("INSERT INTO pcom_profile_events(business_id,revision,actor_kind,actor_id,action,reason,snapshot,created_at) SELECT business_id,revision,'operator',?,'classify',?,"+PROFILE_SNAPSHOT+",unixepoch() FROM pcom_profiles WHERE business_id=? AND revision=? AND activity=? AND "+decided+" AND NOT EXISTS(SELECT 1 FROM pcom_profile_events e WHERE e.business_id=pcom_profiles.business_id AND e.revision=pcom_profiles.revision)").bind(s.actor,reason,b,pr+1,to,...w),
      db.prepare("UPDATE publication_approvals SET approved_activity=?,updated_at=unixepoch() WHERE business_id=? AND EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=publication_approvals.business_id AND p.revision=? AND p.activity=?) AND "+decided).bind(to,b,pr+1,to,...w),
      // Category-dependent products leave the catalogue atomically; rows and history remain. Live menus are then republished or withdrawn.
      ...(drop?[db.prepare("INSERT INTO entry_lifecycle_events(business_id,catalogue_id,entry_id,state,actor_id,cause,created_at) SELECT e.business_id,e.catalogue_id,e.id,'archived',"+owner+",'category_change',unixepoch() FROM catalogue_entries e WHERE e.business_id=? AND e.kind=? AND NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id) AND EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=e.business_id AND p.revision=? AND p.activity=?) AND "+decided).bind(b,b,drop,pr+1,to,...w),
        db.prepare("INSERT INTO entry_lifecycle SELECT e.business_id,e.catalogue_id,e.id,'archived',"+owner+",unixepoch() FROM catalogue_entries e WHERE e.business_id=? AND e.kind=? AND NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id) AND EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=e.business_id AND p.revision=? AND p.activity=?) AND "+decided).bind(b,b,drop,pr+1,to,...w)]:[]),
      db.prepare("UPDATE catalogues SET status='draft',public_version=NULL,revision=revision+1 WHERE business_id=? AND status='published' AND NOT EXISTS(SELECT 1 FROM catalogue_entries e WHERE e.business_id=catalogues.business_id AND e.catalogue_id=catalogues.id AND NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id)) AND EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=catalogues.business_id AND p.revision=? AND p.activity=?) AND "+decided).bind(b,pr+1,to,...w),
      db.prepare("INSERT INTO catalogue_versions SELECT c.business_id,c.id,(SELECT MAX(version)+1 FROM catalogue_versions v WHERE v.business_id=c.business_id AND v.catalogue_id=c.id),"+SNAPSHOT+",unixepoch(),"+owner+" FROM catalogues c WHERE c.business_id=? AND c.status='published' AND c.public_version IS NOT NULL AND EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=c.business_id AND p.revision=? AND p.activity=?) AND "+decided+" AND "+SNAPSHOT+"<>(SELECT v.snapshot FROM catalogue_versions v WHERE v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version)").bind(b,b,pr+1,to,...w),
      db.prepare("UPDATE catalogues SET revision=revision+1,public_version=(SELECT MAX(version) FROM catalogue_versions v WHERE v.business_id=catalogues.business_id AND v.catalogue_id=catalogues.id) WHERE business_id=? AND status='published' AND public_version<(SELECT MAX(version) FROM catalogue_versions v WHERE v.business_id=catalogues.business_id AND v.catalogue_id=catalogues.id) AND "+decided).bind(b,...w));
  }
  const r=await atomic(db,[
    db.prepare("UPDATE publication_reviews SET status=?,revision=revision+1,decided_at=unixepoch(),decided_by=?,decision_reason=? WHERE id=? AND revision=? AND status='pending' AND "+s.sql+" AND (?<>'approved' OR "+guard+") RETURNING id,status,revision").bind(status,s.actor,reason,id,rev,...s.args,status),
    db.prepare("INSERT INTO publication_review_events(review_id,business_id,action,actor_kind,actor_id,reason,created_at) SELECT id,business_id,?,'operator',?,?,unixepoch() FROM publication_reviews WHERE id=? AND revision=? AND status=? AND decided_by=? AND changes()=1").bind(status,s.actor,reason,id,rev+1,status,s.actor),
    db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,?,?,?,unixepoch() WHERE changes()=1").bind(s.actor,'publication.review.'+status,b,reason),
    ...effects
  ]);
  need(r[0].results.length===1,'stale_review');
  return {id,business_id:b,kind:row.kind,status,revision:rev+1};
}
