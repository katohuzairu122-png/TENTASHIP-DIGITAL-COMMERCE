// TCDC-MERCHANT-UX-R03 closure (migration 0050): public business profile (description, accent, map link), catalogue card order,
// stored administrator-decision notices with per-user read marks, and the merchant's ordering preference.
// Merchant text only; never HTML or CSS. Nothing here changes publication, approval or ordering authority.
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
const need=(ok,code)=>{if(!ok)throw Error(code);};
const OWNER=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'");
const BAD=/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u;
export const ACCENTS=['ink','forest','ocean','plum','sunset'];
const ID=/^[a-f0-9]{32}$/;
const blank=v=>v===null||v===undefined||v==='';
function clean(v,max){
  if(blank(v))return null;
  need(typeof v==='string'&&!BAD.test(v),'invalid_profile');
  const t=v.trim().replace(/\s+/g,' ');
  need(t.length>=1&&t.length<=max,'invalid_profile');return t;
}
/** Only an https Google Maps address. Rejects credentials, ports, other hosts and non-map paths. */
export function mapLink(v){
  if(blank(v))return null;
  need(typeof v==='string'&&v.length<=300&&!BAD.test(v),'invalid_profile');
  let u;try{u=new URL(v.trim());}catch{throw Error('invalid_profile');}
  const h=u.hostname.toLowerCase();
  const ok=u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(
    ((h==='www.google.com'||h==='google.com'||h==='maps.google.com')&&(u.pathname==='/maps'||u.pathname.startsWith('/maps/')))||
    (h==='maps.app.goo.gl'&&u.pathname.length>1)||(h==='goo.gl'&&u.pathname.startsWith('/maps/')));
  need(ok,'invalid_profile');need(u.href.length>=20&&u.href.length<=300,'invalid_profile');return u.href;
}
const detailsView=r=>r?{revision:r.revision,description:r.description,accent:r.accent,map_link:r.map_link}:{revision:0,description:null,accent:'ink',map_link:null};
const known=async(db,business,token,role=AUTH)=>{
  const h=await hashToken(token);
  need(await db.prepare("SELECT 1 x FROM pcom_profiles p WHERE p.business_id=? AND EXISTS("+role+")").bind(business,business,h).first(),'not_found');return h;
};

export async function getProfileDetails(db,token,business){
  requireId(business);await known(db,business,token);
  return detailsView(await db.prepare("SELECT * FROM business_profile_details WHERE business_id=?").bind(business).first());
}
export async function putProfileDetails(db,token,business,d){
  requireId(business);
  need(Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=0,'invalid_profile');
  need(ACCENTS.includes(d.accent),'invalid_profile');
  const description=clean(d.description,300),link=mapLink(d.map_link);
  const h=await known(db,business,token,OWNER);
  const a=randomId(),w="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)";
  const r=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,p.business_id,a.user_id,'pcom.profile.details',p.business_id,unixepoch() FROM pcom_profiles p JOIN ("+OWNER+") a LEFT JOIN business_profile_details c ON c.business_id=p.business_id WHERE p.business_id=? AND COALESCE(c.revision,0)=?").bind(a,business,h,business,d.expected_revision),
    db.prepare("INSERT INTO business_profile_details SELECT ?,?,?,?,?,unixepoch() WHERE "+w+" ON CONFLICT(business_id) DO UPDATE SET revision=excluded.revision,description=excluded.description,accent=excluded.accent,map_link=excluded.map_link,updated_at=excluded.updated_at").bind(business,d.expected_revision+1,description,d.accent,link,a,business,business)
  ]);
  need(r[0].meta.changes===1,'profile_stale');
  return getProfileDetails(db,token,business);
}
export async function publicProfile(db,catalogue){
  const r=await db.prepare("SELECT d.description,d.accent,p.activity,p.country FROM catalogues c LEFT JOIN business_profile_details d ON d.business_id=c.business_id LEFT JOIN pcom_profiles p ON p.business_id=c.business_id WHERE c.id=? AND c.status='published' AND "+GUARD).bind(catalogue).first();
  return r?{description:r.description,accent:r.accent??'ink',activity:r.activity??null,country:r.country??null}:{description:null,accent:'ink'};
}

// ---- display order of catalogue cards (owner/manager; presentation only) ----
export async function getCatalogueOrder(db,token,business){
  requireId(business);await known(db,business,token);
  const r=await db.prepare("SELECT catalogue_id FROM catalogue_display_order WHERE business_id=? ORDER BY position,catalogue_id").bind(business).all();
  return {order:r.results.map(x=>x.catalogue_id)};
}
export async function putCatalogueOrder(db,token,business,d){
  requireId(business);
  need(Array.isArray(d.order)&&d.order.length<=100&&d.order.every(x=>typeof x==='string'&&ID.test(x))&&new Set(d.order).size===d.order.length,'invalid_order');
  const h=await known(db,business,token);
  if(d.order.length){
    const mine=await db.prepare("SELECT COUNT(*) n FROM catalogues WHERE business_id=? AND id IN ("+d.order.map(()=>'?').join(',')+")").bind(business,...d.order).first('n');
    need(mine===d.order.length,'invalid_order');
  }
  const a=randomId();
  await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,p.business_id,m.user_id,'pcom.catalogue.order',p.business_id,unixepoch() FROM pcom_profiles p JOIN ("+AUTH+") m WHERE p.business_id=?").bind(a,business,h,business),
    db.prepare("DELETE FROM catalogue_display_order WHERE business_id=? AND EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=?)").bind(business,a,business),
    ...d.order.map((id,i)=>db.prepare("INSERT INTO catalogue_display_order SELECT c.business_id,c.id,? FROM catalogues c WHERE c.business_id=? AND c.id=? AND EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=?)").bind(i,business,id,a,business))
  ]);
  return getCatalogueOrder(db,token,business);
}

// ---- decision notices (created by a trigger when an administrator decides a review; read marks are per user) ----
export async function listNotices(db,token,business){
  requireId(business);const h=await known(db,business,token);
  const r=await db.prepare("SELECT n.id,n.kind,n.outcome,n.created_at,(SELECT 1 FROM decision_notice_reads x WHERE x.notice_id=n.id AND x.user_id IN ("+AUTH+")) AS seen FROM decision_notices n WHERE n.business_id=? ORDER BY n.created_at DESC,n.id LIMIT 30").bind(business,h,business).all();
  const items=r.results.map(x=>({id:x.id,kind:x.kind,outcome:x.outcome,created_at:x.created_at,is_read:x.seen===1}));
  return {unread:items.filter(x=>!x.is_read).length,items};
}
export async function markNoticeRead(db,token,business,d){
  requireId(business);need(typeof d.id==='string'&&ID.test(d.id),'invalid_notice');const h=await known(db,business,token);
  await db.prepare("INSERT OR IGNORE INTO decision_notice_reads SELECT n.id,m.user_id,unixepoch() FROM decision_notices n JOIN ("+AUTH+") m WHERE n.id=? AND n.business_id=?").bind(business,h,d.id,business).run();
  return listNotices(db,token,business);
}

// ---- ordering preference: a recorded wish only; the gated ordering switch is unchanged ----
export async function getOrderingPreference(db,token,business){
  requireId(business);await known(db,business,token);
  const r=await db.prepare("SELECT revision,wants_orders FROM ordering_preferences WHERE business_id=?").bind(business).first();
  return {revision:r?.revision??0,wants_orders:!!r?.wants_orders};
}
export async function putOrderingPreference(db,token,business,d){
  requireId(business);need(Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=0&&typeof d.wants_orders==='boolean','invalid_preference');
  const h=await known(db,business,token);
  const a=randomId(),w="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)";
  const r=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,p.business_id,m.user_id,'pcom.ordering.preference',p.business_id,unixepoch() FROM pcom_profiles p JOIN ("+AUTH+") m LEFT JOIN ordering_preferences o ON o.business_id=p.business_id WHERE p.business_id=? AND COALESCE(o.revision,0)=?").bind(a,business,h,business,d.expected_revision),
    db.prepare("INSERT INTO ordering_preferences SELECT ?,?,?,unixepoch() WHERE "+w+" ON CONFLICT(business_id) DO UPDATE SET revision=excluded.revision,wants_orders=excluded.wants_orders,updated_at=excluded.updated_at").bind(business,d.expected_revision+1,+d.wants_orders,a,business,business)
  ]);
  need(r[0].meta.changes===1,'preference_stale');
  return getOrderingPreference(db,token,business);
}
