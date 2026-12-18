// Private PCOM onboarding, original schema; no publication or verification grant.
import {createHash} from 'node:crypto';
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {credentials,passwordHash,limitRequests} from './identity-d1.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const classes={legal_identity:['individual','sole_proprietor','partnership','company','organization'],workspace:['personal','microbusiness','business','enterprise'],operating_model:['home','mobile','online','physical','multiple'],activity:['products','services','mixed','quotations']};
const defaults={home:'private_inventory',mobile:'mobile_service_area',online:'virtual',physical:'physical_shop',multiple:'private_inventory'};
const auth="SELECT user_id FROM sessions WHERE token_hash=? AND expires_at>unixepoch() AND "+GUARD;
export function need(ok,code='not_found'){if(!ok)throw Error(code);}
export function label(x,max=120,empty=false){need(typeof x==='string'&&[...x].length<=max&&(empty||x.trim())&&!/[\x00-\x1f\x7f\ud800-\udfff]/u.test(x),'invalid_name');return x.trim();}
function tz(x){need(typeof x==='string'&&x.length<=100&&/^[A-Za-z0-9_+./-]+$/.test(x)&&!x.includes('..')&&!x.startsWith('/'),'invalid_timezone');try{new Intl.DateTimeFormat('en',{timeZone:x});}catch{throw Error('invalid_timezone');}return x;}
function canon(x){return JSON.stringify(x,Object.keys(x).sort()).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));}
function values(d){
 const c={};for(const [k,v] of Object.entries(classes)){need(v.includes(d[k]),'invalid_classification');c[k]=d[k];}
 need(typeof d.country==='string'&&/^[A-Z]{2}$/.test(d.country),'invalid_country_code');c.country=d.country;
 need(typeof d.phone==='string'&&/^\+[1-9][0-9]{7,14}$/.test(d.phone),'invalid_phone');
 need(typeof d.request_key==='string'&&/^[a-f0-9]{32,64}$/.test(d.request_key),'invalid_request_key');
 return {c,n:label(d.account_name),p:d.phone,name:label(d.business_name),tz:tz(d.timezone),key:sha(d.request_key)};
}
function participation(r){
 return r?{business_id:r.business_id,enrolled:true,revision:r.revision,classification:Object.fromEntries([...Object.keys(classes),'country'].map(k=>[k,r[k]])),local_reviews:Object.fromEntries(['contact_review','identity_review','eligibility_review'].map(k=>[k,!!r[k]])),local_capabilities:Object.fromEntries(['publication','orders','appointments','requests'].map(k=>[k,!!r[k]])),review_scope:'synthetic_local_only',production_identity_verified:false,legal_eligibility_verified:false,payment_enabled:false,production_authorized:false}:null;
}
function loc(r){return {id:r.branch_id,kind:r.kind,private_label:r.private_label,operational_label:r.name,timezone:r.timezone,is_default:!!r.is_default,public_address:false,pickup_enabled:false};}
const locationSQL="SELECT l.*,br.name,br.timezone FROM pcom_locations l JOIN branches br ON br.business_id=l.business_id AND br.id=l.branch_id";
const owner=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'");
export async function accountView(db,token){
 const r=await db.prepare("SELECT s.user_id,a.display_name,a.declared_phone FROM ("+auth+") s LEFT JOIN pcom_accounts a ON a.user_id=s.user_id").bind(await hashToken(token)).first();need(r,'authentication_required');
 return {enrolled:r.display_name!==null,account_name:r.display_name??null,phone:r.declared_phone??null,contact_verified:false};
}
export async function profileList(db,token){
 const h=await hashToken(token);
 const r=await atomic(db,[db.prepare(auth).bind(h),db.prepare("SELECT b.id,b.name,m.role,p.*,EXISTS(SELECT 1 FROM pcom_locations l WHERE l.business_id=b.id AND l.is_default=1) managed FROM businesses b JOIN memberships m ON m.business_id=b.id JOIN pcom_profiles p ON p.business_id=b.id JOIN ("+auth+") s ON s.user_id=m.user_id WHERE m.role IN ('owner','manager') ORDER BY b.id LIMIT 100").bind(h)]);
 need(r[0].results.length===1,'authentication_required');
 return {items:r[1].results.map(x=>({id:x.id,name:x.name,role:x.role,participation:participation(x),managed_locations:!!x.managed}))};
}
export async function profileView(db,token,b){
 requireId(b);const r=await atomic(db,[db.prepare(AUTH).bind(b,await hashToken(token)),db.prepare("SELECT * FROM pcom_profiles WHERE business_id=? AND EXISTS("+AUTH+")").bind(b,b,await hashToken(token))]);need(r[0].results.length===1);
 return participation(r[1].results[0])??{business_id:b,enrolled:false,revision:0,legacy_local_compatibility:true,production_authorized:false,payment_enabled:false};
}
export async function profileLocations(db,token,b){
 requireId(b);const h=await hashToken(token),r=await atomic(db,[db.prepare("SELECT p.business_id FROM pcom_profiles p WHERE p.business_id=? AND EXISTS("+AUTH+")").bind(b,b,h),db.prepare(locationSQL+" WHERE l.business_id=? AND EXISTS("+AUTH+") ORDER BY l.is_default DESC,l.created_at,l.branch_id").bind(b,b,h)]);
 need(r[0].results.length===1);return {items:r[1].results.map(loc),legacy_branches_require_review:!r[1].results.some(x=>x.is_default===1)};
}
export async function createProfile(db,token,d,ip,register=false){
 const v=values(d),b=randomId(),branch=randomId(),u=register?randomId():null,ids=[randomId(),randomId(),randomId()];
 const fp=sha(canon({...v.c,business_name:v.name,timezone:v.tz}));let selector,params,statements=[];
 if(register){
  await limitRequests(db,'register:'+ip,10);
  const email=credentials(d.email,d.password),ph=await passwordHash(d.password);
  statements.push(db.prepare("INSERT INTO users SELECT ?,?,?,unixepoch() WHERE "+GUARD+" ON CONFLICT(email) DO NOTHING").bind(u,email,ph));
  selector="SELECT id AS user_id FROM users WHERE id=? AND "+GUARD;params=[u];
 }else{
  selector=auth;params=[await hashToken(token)];
 }
 // Business insertion is the fresh-operation witness. Replay cannot create any
 // additional account, profile, branch, or audit records.
 statements.push(db.prepare("INSERT INTO businesses SELECT ?,?,unixepoch() FROM ("+selector+") s WHERE NOT EXISTS(SELECT 1 FROM pcom_profile_creations p WHERE p.user_id=s.user_id AND p.request_key=?) AND NOT EXISTS(SELECT 1 FROM pcom_accounts a WHERE a.user_id=s.user_id AND (a.display_name<>? OR a.declared_phone<>?)) AND (SELECT COUNT(*) FROM memberships m WHERE m.user_id=s.user_id)<100 AND (SELECT COUNT(*) FROM pcom_profile_creations p WHERE p.user_id=s.user_id)<20").bind(b,v.name,...params,v.key,v.n,v.p));
 statements.push(
  db.prepare("INSERT INTO pcom_accounts SELECT s.user_id,?,?,unixepoch() FROM ("+selector+") s JOIN businesses b ON b.id=? WHERE 1 ON CONFLICT(user_id) DO NOTHING").bind(v.n,v.p,...params,b),
  db.prepare("INSERT INTO memberships SELECT b.id,s.user_id,'owner',NULL FROM businesses b JOIN ("+selector+") s WHERE b.id=?").bind(...params,b),
  db.prepare("INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision) SELECT id,?,?,?,?,?,1 FROM businesses WHERE id=?").bind(...Object.values(v.c),b),
  db.prepare("INSERT INTO branches SELECT ?,id,'Operational location 1',? FROM businesses WHERE id=?").bind(branch,v.tz,b),
  db.prepare("INSERT INTO pcom_locations SELECT id,?,?,'Default operational location',1,unixepoch() FROM businesses WHERE id=?").bind(branch,defaults[v.c.operating_model],b),
  db.prepare("INSERT INTO pcom_profile_creations SELECT m.user_id,?,?,m.business_id,unixepoch() FROM memberships m WHERE m.business_id=?").bind(v.key,fp,b),
  ...[['business.create',b],['pcom.classify',b],['pcom.location.create',branch]].map(([action,target],i)=>db.prepare("INSERT INTO identity_audit SELECT ?,m.business_id,m.user_id,?,?,unixepoch() FROM memberships m WHERE m.business_id=?").bind(ids[i],action,target,b)),
  db.prepare("INSERT INTO pcom_profile_events(business_id,revision,actor_kind,actor_id,action,reason,snapshot,created_at) SELECT m.business_id,1,'merchant',m.user_id,'classify','Atomic local onboarding',?,unixepoch() FROM memberships m WHERE m.business_id=?").bind(JSON.stringify(participation({business_id:b,revision:1,...v.c})),b)
 );
 const replay="SELECT p.business_id,p.fingerprint,s.user_id FROM pcom_profile_creations p JOIN ("+selector+") s ON s.user_id=p.user_id JOIN memberships m ON m.business_id=p.business_id AND m.user_id=s.user_id AND m.role='owner' JOIN pcom_accounts a ON a.user_id=s.user_id WHERE p.request_key=? AND a.display_name=? AND a.declared_phone=?";
 statements.push(db.prepare(replay).bind(...params,v.key,v.n,v.p));
 // All three response reads share the mutation transaction.
 statements.push(db.prepare("SELECT b.id,b.name,p.* FROM ("+replay+") w JOIN businesses b ON b.id=w.business_id JOIN pcom_profiles p ON p.business_id=b.id").bind(...params,v.key,v.n,v.p));
 statements.push(db.prepare(locationSQL+" JOIN ("+replay+") w ON w.business_id=l.business_id WHERE l.is_default=1").bind(...params,v.key,v.n,v.p));
 const r=await atomic(db,statements),w=r.at(-3).results[0],p=r.at(-2).results[0],l=r.at(-1).results[0];
 need(w&&p&&l,register?'account_unavailable':'profile_unavailable');need(w.fingerprint===fp,'request_key_conflict');
 const profile={id:p.id,name:p.name,role:'owner',participation:participation(p),default_location:loc(l)};
 return register?{account_id:w.user_id,profile,contact_verified:false,sign_in_required:true}:{...profile,created:p.id===b};
}
export async function addLocation(db,token,b,d){
 requireId(b);const kind=d.kind;need(['private_inventory','warehouse','collection_point','physical_shop','mobile_service_area','virtual'].includes(kind),'invalid_location');
 const privateLabel=label(d.private_label),zone=tz(d.timezone),h=await hashToken(token),branch=randomId(),audit=randomId();
 const r=await atomic(db,[
  db.prepare("INSERT INTO branches SELECT ?,p.business_id,'Operational location '||((SELECT COUNT(*) FROM branches WHERE business_id=p.business_id)+1),? FROM pcom_profiles p WHERE p.business_id=? AND EXISTS("+owner+") AND EXISTS(SELECT 1 FROM pcom_locations l WHERE l.business_id=p.business_id AND l.is_default=1) AND (SELECT COUNT(*) FROM branches WHERE business_id=p.business_id)<20 AND EXISTS(SELECT 1 FROM licence_policy policy WHERE policy.id=1 AND (EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id=p.business_id AND l.status='active' AND l.starts_at<=unixepoch() AND l.expires_at>unixepoch() AND (SELECT COUNT(*) FROM branches WHERE business_id=p.business_id)<CASE l.plan_id WHEN 'starter' THEN 1 WHEN 'growth' THEN 5 WHEN 'white_label' THEN 10 WHEN 'enterprise' THEN 100 ELSE 0 END) OR (policy.strict=0 AND NOT EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id=p.business_id))))").bind(branch,zone,b,b,h),
  db.prepare("INSERT INTO pcom_locations SELECT business_id,id,?,?,0,unixepoch() FROM branches WHERE business_id=? AND id=?").bind(kind,privateLabel,b,branch),
  db.prepare("INSERT INTO identity_audit SELECT ?,l.business_id,a.user_id,'pcom.location.create',l.branch_id,unixepoch() FROM pcom_locations l JOIN ("+owner+") a WHERE l.business_id=? AND l.branch_id=?").bind(audit,b,h,b,branch),
  db.prepare(locationSQL+" WHERE l.business_id=? AND l.branch_id=? AND EXISTS("+owner+")").bind(b,branch,b,h)
 ]);need(r[3].results.length===1,'location_unavailable');return loc(r[3].results[0]);
}
