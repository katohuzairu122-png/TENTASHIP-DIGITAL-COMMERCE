// Isolated Node/Miniflare named MFA login and governance. Explicit factor authorization,
// setup and confirmation. No HTTP route or production authority.
import {createHash,createHmac,createDecipheriv,createCipheriv,randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {GUARD,atomic,randomId,requireId} from './commercial-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
const derive=promisify(scrypt),sha=v=>createHash('sha256').update(v).digest('hex');
const MODE="EXISTS(SELECT 1 FROM system_metadata WHERE key='institutional_authority_mode' AND value='named_mfa_v1')";
const ABSENT="NOT EXISTS(SELECT 1 FROM system_metadata WHERE key='institutional_authority_mode')";
function need(ok,code='institutional_unavailable'){if(!ok)throw Error(code);}
function custody(key,id,hex){
  need(Buffer.isBuffer(key)&&key.length===32&&typeof hex==='string'&&/^[0-9a-f]{98}$/i.test(hex));
  const raw=Buffer.from(hex,'hex');need(raw[0]===1);
  try{const d=createDecipheriv('aes-256-gcm',key,raw.subarray(1,13));d.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+id));d.setAuthTag(raw.subarray(33));return Buffer.concat([d.update(raw.subarray(13,33)),d.final()]);}catch{throw Error('institutional_unavailable');}
}
function counterFor(seed,code,now,last){
  if(typeof code!=='string'||!/^[0-9]{6}$/.test(code))return null;
  let result=null;
  for(let n=Math.max(0,Math.floor(now/30)-1);n<=Math.floor(now/30)+1;n++){
    const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const mac=createHmac('sha1',seed).update(b).digest(),offset=mac[19]&15;
    const value=String((mac.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
    if(timingSafeEqual(Buffer.from(value),Buffer.from(code))&&n>last)result=n;
  }
  return result;
}
async function primary(db,email,password,ip){
  need(typeof email==='string'&&email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())&&!/[\x00-\x1f\ud800-\udfff]/u.test(email)&&typeof password==='string'&&[...password].length>=12&&[...password].length<=128&&!/[\ud800-\udfff]/u.test(password),'invalid_credentials');
  email=email.trim().toLowerCase();
  await limitRequests(db,'institutional-mfa-ip:'+trustedOrigin(ip),30);
  await limitRequests(db,'institutional-mfa-account:'+email,10);
  const a=await db.prepare("SELECT a.id,a.password_hash,a.revision,a.state,f.state factor_state,hex(f.encrypted_seed) seed,f.last_counter,f.setup_hash,f.setup_expires_at FROM institutional_accounts a LEFT JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE a.email=? AND "+GUARD).bind(email).first();
  const valid=typeof a?.password_hash==='string'&&/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(a.password_hash),stored=valid?a.password_hash:'0'.repeat(32)+':'+'0'.repeat(64),[salt,digest]=stored.split(':');
  const actual=await derive(password,Buffer.from(salt,'hex'),32,{N:16384,r:8,p:1,maxmem:32*1024*1024});
  need(timingSafeEqual(actual,Buffer.from(digest,'hex'))&&valid&&a.state==='pending_mfa' ,'invalid_credentials');
  return {...a,stored};
}
export async function loginInstitutional(db,key,email,password,code,ip){
  const a=await primary(db,email,password,ip),stored=a.stored;
  need(a.factor_state==='confirmed','invalid_credentials');
  const seed=custody(key,a.id,a.seed),n=counterFor(seed,code,Math.floor(Date.now()/1000),a.last_counter);seed.fill(0);
  need(n!==null,'invalid_credentials');
  const raw='tcdc_inst_'+randomBytes(32).toString('base64url'),h=sha(raw),event=randomId();
  // Witness inserted only if all verified inputs, factor bytes, replay fence
  // and the time window still hold inside the serialized transaction.
  const witness="EXISTS(SELECT 1 FROM institutional_auth_events e WHERE e.id=? AND e.account_id=?)";
  const r=await atomic(db,[
    db.prepare("INSERT INTO institutional_auth_events SELECT ?,a.id,'session.issue',unixepoch() FROM institutional_accounts a JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE a.id=? AND a.revision=? AND a.password_hash=? AND a.state='pending_mfa' AND f.state='confirmed' AND hex(f.encrypted_seed)=? AND f.last_counter<? AND ? BETWEEN CAST(unixepoch()/30 AS INTEGER)-1 AND CAST(unixepoch()/30 AS INTEGER)+1 AND "+GUARD+" AND ("+MODE+" OR "+ABSENT+")").bind(event,a.id,a.revision,stored,a.seed,n,n),
    db.prepare("UPDATE institutional_mfa_factors SET last_counter=? WHERE account_id=? AND "+witness).bind(n,a.id,event,a.id),
    db.prepare("DELETE FROM institutional_sessions WHERE (account_id=? OR expires_at<=unixepoch()) AND "+witness).bind(a.id,event,a.id),
    db.prepare("INSERT INTO institutional_sessions SELECT ?,a.id,a.revision,e.created_at,e.created_at+86400 FROM institutional_accounts a JOIN institutional_auth_events e ON e.account_id=a.id WHERE e.id=? AND a.id=?").bind(h,event,a.id),
    db.prepare("SELECT expires_at,("+MODE+") AS enabled FROM institutional_sessions WHERE token_hash=?").bind(h)
  ]);
  need(r[4].results.length===1,'invalid_credentials');
  const row=r[4].results[0];return {access_token:raw,token_type:'Bearer',expires_at:row.expires_at,platform_authority:!!row.enabled};
}
const session="SELECT a.id,a.role,a.revision,hex(f.encrypted_seed) seed,s.expires_at FROM institutional_sessions s JOIN institutional_accounts a ON a.id=s.account_id JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE s.token_hash=? AND s.expires_at>unixepoch() AND s.account_revision=a.revision AND a.state='pending_mfa' AND f.state='confirmed' AND "+GUARD;
async function checked(db,key,token){
  need(typeof token==='string'&&/^tcdc_inst_[A-Za-z0-9_-]{43}$/.test(token),'platform_authentication_required');
  const h=sha(token),a=await db.prepare(session).bind(h).first();need(a,'platform_authentication_required');custody(key,a.id,a.seed).fill(0);
  return {h,a};
}
const guard="EXISTS(SELECT 1 FROM ("+session+") x WHERE x.id=? AND x.revision=? AND x.seed=? AND x.role='operator')";
export async function activateNamedAuthority(db,key,token){
  const {h,a}=await checked(db,key,token),actor='institutional:'+a.id;
  const r=await atomic(db,[
    db.prepare("INSERT INTO system_metadata SELECT 'institutional_authority_mode','named_mfa_v1' WHERE "+ABSENT+" AND "+guard+" RETURNING value").bind(h,a.id,a.revision,a.seed),
    db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,'authority.named_mfa.enable','institutional_authority_mode','Synthetic named MFA authority enabled',unixepoch() WHERE changes()=1").bind(actor),
    db.prepare("UPDATE platform_credentials SET revoked_at=unixepoch() WHERE revoked_at IS NULL AND changes()=1")
  ]);
  need(r[0].results.length===1,'transition_not_allowed');return {mode:'named_mfa_v1',legacy_revoked:r[2].meta.changes,production_authorized:false};
}
export async function changeNamedControls(db,key,token,expected,orders,requests,reason){
  need(Number.isSafeInteger(expected)&&expected>=0&&typeof orders==='boolean'&&typeof requests==='boolean'&&typeof reason==='string'&&reason.trim()&&[...reason.trim()].length<=120&&!/[\x00-\x1f\ud800-\udfff]/u.test(reason),'invalid_controls');
  const {h,a}=await checked(db,key,token),actor='institutional:'+a.id;
  const r=await atomic(db,[
    db.prepare("UPDATE platform_controls SET orders_paused=?,requests_paused=?,revision=revision+1 WHERE id=1 AND revision=? AND "+MODE+" AND "+guard+" RETURNING revision").bind(+orders,+requests,expected,h,a.id,a.revision,a.seed),
    db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,'controls.change',?,?,unixepoch() WHERE changes()=1").bind(actor,'orders='+Number(orders)+',requests='+Number(requests),reason.trim())
  ]);
  need(r[0].results.length===1,'platform_forbidden_or_stale');return r[0].results[0];
}
export async function logoutInstitutional(db,key,token){
  const {h,a}=await checked(db,key,token);
  const r=await atomic(db,[
    db.prepare("DELETE FROM institutional_sessions WHERE token_hash=? AND EXISTS(SELECT 1 FROM ("+session+") x WHERE x.id=? AND x.revision=? AND x.seed=?) RETURNING account_id").bind(h,h,a.id,a.revision,a.seed),
    db.prepare("INSERT INTO institutional_auth_events SELECT ?,?,'session.revoke',unixepoch() WHERE changes()=1").bind(randomId(),a.id)
  ]);
  need(r[0].results.length===1,'platform_authentication_required');return {status:'revoked'};
}

const challenge=x=>{need(typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x),'invalid_credentials');return sha(x);};
const fresh=()=>randomBytes(32).toString('base64url');
const current="EXISTS(SELECT 1 FROM institutional_accounts a WHERE a.id=institutional_mfa_factors.account_id AND a.state='pending_mfa' AND a.revision=? AND a.password_hash=?)";
const authEvent="INSERT INTO institutional_auth_events SELECT ?,?,?,unixepoch() WHERE changes()=1";
// Trusted local OS operation: never replace a confirmed factor.
export async function authorizeInstitutionalFactorLocal(db,account){
  requireId(account);const key=fresh();
  const r=await atomic(db,[
    db.prepare("INSERT INTO institutional_mfa_factors SELECT id,'authorized',NULL,?,unixepoch()+600,NULL,-1 FROM institutional_accounts WHERE id=? AND state='pending_mfa' AND "+GUARD+" ON CONFLICT(account_id) DO UPDATE SET state='authorized',encrypted_seed=NULL,setup_hash=excluded.setup_hash,setup_expires_at=excluded.setup_expires_at,confirmed_at=NULL,last_counter=-1 WHERE institutional_mfa_factors.state<>'confirmed' AND institutional_mfa_factors.setup_expires_at<=unixepoch() RETURNING setup_expires_at").bind(sha(key),account),
    db.prepare(authEvent).bind(randomId(),account,'factor.authorize')
  ]);
  need(r[0].results.length===1,'transition_not_allowed');return {authorization:key,expires_at:r[0].results[0].setup_expires_at,access_enabled:false};
}
function base32(seed){
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,value=0,out='';
  for(const b of seed){value=(value<<8)|b;bits+=8;while(bits>=5){bits-=5;out+=alphabet[(value>>>bits)&31];}}
  if(bits)out+=alphabet[(value<<(5-bits))&31];return out;
}
export async function startInstitutionalFactor(db,key,email,password,authorization,ip){
  const a=await primary(db,email,password,ip),hash=challenge(authorization);
  need(Buffer.isBuffer(key)&&key.length===32);
  const seed=randomBytes(20),nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce),token=fresh();
  c.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+a.id));
  const encrypted=Buffer.concat([Buffer.from([1]),nonce,c.update(seed),c.final(),c.getAuthTag()]),encoded=base32(seed);seed.fill(0);
  const r=await atomic(db,[
    db.prepare("UPDATE institutional_mfa_factors SET state='pending',encrypted_seed=?,setup_hash=?,setup_expires_at=unixepoch()+600 WHERE account_id=? AND state='authorized' AND setup_hash=? AND setup_expires_at>unixepoch() AND "+current+" AND "+GUARD+" RETURNING setup_expires_at").bind(Array.from(encrypted),sha(token),a.id,hash,a.revision,a.password_hash),
    db.prepare(authEvent).bind(randomId(),a.id,'factor.start')
  ]);
  need(r[0].results.length===1,'invalid_credentials');
  return {seed_base32:encoded,confirmation:token,expires_at:r[0].results[0].setup_expires_at,period:30,digits:6,algorithm:'SHA1',access_enabled:false};
}
export async function confirmInstitutionalFactor(db,key,email,password,confirmation,code,ip){
  const a=await primary(db,email,password,ip),hash=challenge(confirmation);
  need(a.factor_state==='pending'&&a.setup_hash===hash&&a.setup_expires_at>Math.floor(Date.now()/1000),'invalid_credentials');
  const seed=custody(key,a.id,a.seed),n=counterFor(seed,code,Math.floor(Date.now()/1000),-1);seed.fill(0);
  need(n!==null,'invalid_credentials');
  const r=await atomic(db,[
    db.prepare("UPDATE institutional_mfa_factors SET state='confirmed',setup_hash=NULL,setup_expires_at=NULL,confirmed_at=unixepoch(),last_counter=? WHERE account_id=? AND state='pending' AND setup_hash=? AND setup_expires_at>unixepoch() AND hex(encrypted_seed)=? AND ? BETWEEN CAST(unixepoch()/30 AS INTEGER)-1 AND CAST(unixepoch()/30 AS INTEGER)+1 AND "+current+" AND "+GUARD+" RETURNING account_id").bind(n,a.id,hash,a.seed,n,a.revision,a.password_hash),
    db.prepare(authEvent).bind(randomId(),a.id,'factor.confirm')
  ]);
  need(r[0].results.length===1,'invalid_credentials');return {mfa_enrolled:true,access_enabled:false,login_required:true};
}
const readScopes=['overview.read','controls.read','businesses.read','incidents.read','audit.read','privacy.read','policies.read'];
const scopes={operator:[...readScopes,'controls.write','businesses.write','incidents.write','privacy.write','policies.write','policy_review.write','pcom.write'],auditor:readScopes,incident_responder:['incidents.read','incidents.write'],privacy_reviewer:['privacy.read','privacy.write','policies.read','policy_review.write'],audit_reviewer:['audit.read']};
export async function institutionalSessionStatus(db,key,token){
  const {h,a}=await checked(db,key,token);
  const row=await db.prepare("SELECT a.id,a.email,a.label,a.role,x.expires_at,("+MODE+") AS enabled FROM ("+session+") x JOIN institutional_accounts a ON a.id=x.id WHERE x.id=? AND x.revision=? AND x.seed=? AND ("+MODE+" OR "+ABSENT+")").bind(h,a.id,a.revision,a.seed).first();
  need(row,'platform_authentication_required');const {enabled,...safe}=row;
  return {...safe,mfa_authenticated:true,scope:'institutional.session.self',platform_authority:!!enabled,permissions:enabled?[...scopes[row.role]].sort():[]};
}

// Scope is checked both against the custody-verified session and inside the
// same D1 batch as the read or mutation. Named mode is mandatory.
const reviewKeys=['contact_review','identity_review','eligibility_review','publication','orders','appointments','requests'];
function profileResult(r){return {business_id:r.business_id,enrolled:true,revision:r.revision,classification:Object.fromEntries(['legal_identity','workspace','operating_model','activity','country'].map(k=>[k,r[k]])),local_reviews:Object.fromEntries(reviewKeys.slice(0,3).map(k=>[k,!!r[k]])),local_capabilities:Object.fromEntries(reviewKeys.slice(3).map(k=>[k,!!r[k]])),review_scope:'synthetic_local_only',production_identity_verified:false,legal_eligibility_verified:false,payment_enabled:false,production_authorized:false};}
async function scoped(db,key,token,scope){
 const {h,a}=await checked(db,key,token);
 need(scopes[a.role]?.includes(scope),'platform_forbidden');
 const sql="("+MODE+") AND EXISTS(SELECT 1 FROM ("+session+") x WHERE x.id=? AND x.revision=? AND x.seed=? AND x.role=?)";
 return {sql,args:[h,a.id,a.revision,a.seed,a.role],actor:'institutional:'+a.id,a};
}
export async function readNamedPlatform(db,key,token,resource,target=null){
 const s=await scoped(db,key,token,resource==='pcom'?'pcom.write':resource+'.read');
 const allowed=db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args);
 const tables={controls:"SELECT orders_paused,requests_paused,revision FROM platform_controls WHERE id=1 AND ",businesses:"SELECT b.id,b.name,b.created_at,COALESCE(g.state,'normal') governance_state,COALESCE(g.revision,0) revision,l.status,l.starts_at,l.expires_at,l.plan_id FROM businesses b LEFT JOIN business_governance g ON g.business_id=b.id LEFT JOIN commercial_licences l ON l.business_id=b.id WHERE ",incidents:"SELECT * FROM platform_incidents WHERE ",audit:"SELECT * FROM platform_events WHERE "};
 if(resource==='pcom'){requireId(target);const r=await atomic(db,[allowed,db.prepare("SELECT * FROM pcom_profiles WHERE business_id=? AND "+s.sql).bind(target,...s.args)]);need(r[0].results.length===1,'platform_forbidden');need(r[1].results.length===1,'not_found');return profileResult(r[1].results[0]);}
 if(resource==='overview'){
 const names={businesses:'businesses',branches:'branches',catalogues:'catalogues',orders:'commerce_orders',incidents:'platform_incidents',migrations:'schema_migrations',open_incidents:"platform_incidents WHERE state='open'"};
 const r=await atomic(db,[allowed,db.prepare("SELECT "+Object.entries(names).map(([n,t])=>"(SELECT COUNT(*) FROM "+t+") "+n).join(',')+" WHERE "+s.sql).bind(...s.args),db.prepare("SELECT state,COUNT(*) n FROM jobs WHERE "+s.sql+" GROUP BY state").bind(...s.args)]);
 need(r[0].results.length===1&&r[1].results.length===1,'platform_forbidden');return {actor:{id:s.actor,role:s.a.role,authentication:'named_mfa',permissions:[...scopes[s.a.role]].sort()},counts:r[1].results[0],jobs:Object.fromEntries(r[2].results.map(x=>[x.state,x.n])),environment:'test',database_bytes:null,wal_bytes:null,billing_live:false,provider_costs:null,cost_status:'not_connected',health_scope:'isolated_d1_snapshot'};
 }
 need(Object.hasOwn(tables,resource),'not_found');
 const order={controls:'',businesses:' ORDER BY b.id LIMIT 100',incidents:' ORDER BY updated_at DESC,id LIMIT 100',audit:' ORDER BY seq DESC LIMIT 100'}[resource];
 const r=await atomic(db,[allowed,db.prepare(tables[resource]+s.sql+order).bind(...s.args)]);need(r[0].results.length===1,'platform_forbidden');
 if(resource==='controls')return r[1].results[0];
 const items=r[1].results;if(resource==='businesses')for(const x of items)x.licence_status=x.status===null?'unassigned':x.status!=='active'?x.status:x.starts_at>Math.floor(Date.now()/1000)?'pending':x.expires_at<=Math.floor(Date.now()/1000)?'expired':'active';
 return {items,limit:100};
}
export async function changeNamedPlatform(db,key,token,resource,target,d){
 if(resource==='controls')return changeNamedControls(db,key,token,d.expected_revision,d.orders_paused,d.requests_paused,d.reason);
 const s=await scoped(db,key,token,resource==='pcom'?'pcom.write':resource+'.write');
 const reason=d.reason;need(typeof reason==='string'&&reason.trim()&&[...reason.trim()].length<=120&&!/[\x00-\x1f\ud800-\udfff]/u.test(reason),'invalid_controls');
 let stmt,action,extra=[];
 if(resource==='businesses'){
 requireId(target);need(['normal','review','paused'].includes(d.state)&&Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=0,'invalid_controls');
 stmt=db.prepare("INSERT INTO business_governance SELECT id,?,?,unixepoch() FROM businesses WHERE id=? AND COALESCE((SELECT revision FROM business_governance WHERE business_id=businesses.id),0)=? AND "+s.sql+" ON CONFLICT(business_id) DO UPDATE SET state=excluded.state,revision=excluded.revision,updated_at=excluded.updated_at RETURNING state,revision").bind(d.state,d.expected_revision+1,target,d.expected_revision,...s.args);action='business.'+d.state;
 }else if(resource==='incidents'&&!target){
 need(typeof d.title==='string'&&d.title.trim()&&[...d.title.trim()].length<=120&&!/[\x00-\x1f\ud800-\udfff]/u.test(d.title)&&['low','medium','high','critical'].includes(d.severity),'invalid_controls');
 target=randomId();stmt=db.prepare("INSERT INTO platform_incidents SELECT ?,?,?,'open',1,unixepoch(),unixepoch() WHERE "+s.sql+" RETURNING id,state,revision").bind(target,d.title.trim(),d.severity,...s.args);action='incident.open';
 }else if(resource==='incidents'){
 requireId(target);need(Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=1,'invalid_controls');
 stmt=db.prepare("UPDATE platform_incidents SET state='resolved',revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND state='open' AND "+s.sql+" RETURNING id,state,revision").bind(target,d.expected_revision,...s.args);action='incident.resolve';
 }else if(resource==='pcom'){
 requireId(target);need(Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=1&&reviewKeys.every(k=>typeof d[k]==='boolean'),'invalid_review');
 need((!d.identity_review||d.contact_review)&&(!d.eligibility_review||d.identity_review)&&(!d.publication||d.eligibility_review)&&(!reviewKeys.slice(4).some(k=>d[k])||d.publication),'review_prerequisites_required');
 // A legacy operator capability change is never an approval: enabling publication needs a completed review for the current category.
 if(d.publication)need(await db.prepare("SELECT 1 FROM pcom_profiles p WHERE p.business_id=? AND (p.publication=1 OR EXISTS(SELECT 1 FROM publication_approvals a WHERE a.business_id=p.business_id AND a.business_approved=1 AND a.approved_activity=p.activity))").bind(target).first(),'review_required');
 stmt=db.prepare("UPDATE pcom_profiles SET contact_review=?,identity_review=?,eligibility_review=?,publication=?,orders=?,appointments=?,requests=?,revision=revision+1 WHERE business_id=? AND revision=? AND "+s.sql+" RETURNING *").bind(...reviewKeys.map(k=>+d[k]),target,d.expected_revision,...s.args);action='pcom.review';
 // Witness is the immutable revision-unique profile event. Snapshot uses the
 // original public review contract and never contains account contact data.
 const snap="json_object('business_id',business_id,'enrolled',json('true'),'revision',revision,'classification',json_object('legal_identity',legal_identity,'workspace',workspace,'operating_model',operating_model,'activity',activity,'country',country),'local_reviews',json_object('contact_review',json(CASE contact_review WHEN 1 THEN 'true' ELSE 'false' END),'identity_review',json(CASE identity_review WHEN 1 THEN 'true' ELSE 'false' END),'eligibility_review',json(CASE eligibility_review WHEN 1 THEN 'true' ELSE 'false' END)),'local_capabilities',json_object('publication',json(CASE publication WHEN 1 THEN 'true' ELSE 'false' END),'orders',json(CASE orders WHEN 1 THEN 'true' ELSE 'false' END),'appointments',json(CASE appointments WHEN 1 THEN 'true' ELSE 'false' END),'requests',json(CASE requests WHEN 1 THEN 'true' ELSE 'false' END)),'review_scope','synthetic_local_only','production_identity_verified',json('false'),'legal_eligibility_verified',json('false'),'payment_enabled',json('false'),'production_authorized',json('false'))";
 // Audit first; its changes() gates the profile event, which in turn gates withdrawal.
 extra=[db.prepare("INSERT INTO pcom_profile_events(business_id,revision,actor_kind,actor_id,action,reason,snapshot,created_at) SELECT business_id,revision,'operator',?,'review',?,"+snap+",unixepoch() FROM pcom_profiles WHERE business_id=? AND revision=? AND changes()=1").bind(s.actor,reason.trim(),target,d.expected_revision+1),db.prepare("UPDATE catalogues SET status='draft',public_version=NULL,revision=revision+1 WHERE business_id=? AND status='published' AND ?=0 AND changes()=1").bind(target,+d.publication)];
 }else throw Error('not_found');
 const r=await atomic(db,[stmt,db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,?,?,?,unixepoch() WHERE changes()=1").bind(s.actor,action,target,reason.trim()),...extra]);
 need(r[0].results.length===1,'platform_forbidden_or_stale');return resource==='pcom'?profileResult(r[0].results[0]):r[0].results[0];
}

// Internal scoped SQL witness for delegated governance; not a public endpoint.
export {scoped as namedGovernanceScope};

// Non-secret workspace posture for the sign-in page. Reveals only whether named MFA authority is on and whether any
// unexpired legacy synthetic credential still exists, so the interface can hide legacy access once it is retired.
export async function institutionalPublicStatus(db){
  const r=await db.prepare("SELECT ("+MODE+") AS named,EXISTS(SELECT 1 FROM platform_credentials WHERE revoked_at IS NULL AND expires_at>unixepoch()) AS legacy WHERE "+GUARD).first();
  need(r);return {named_authority:!!r.named,legacy_access_available:!r.named&&!!r.legacy};
}

// TCDC-ADMIN-MANAGEMENT-01: owner-bound delegated administrator management.
// The immutable (through HTTP) root binding is established by the existing
// Cloudflare custody holder offline. Being an operator alone never confers it.
const OWNER="EXISTS(SELECT 1 FROM system_metadata WHERE key='institutional_owner_account_id' AND value=?)";
async function ownerScope(db,key,token){
  const {h,a}=await checked(db,key,token);
  need(a.role==='operator','platform_forbidden');
  const sql="("+MODE+") AND "+guard+" AND "+OWNER,args=[h,a.id,a.revision,a.seed,a.id];
  const row=await db.prepare("SELECT email FROM institutional_accounts WHERE id=? AND "+sql).bind(a.id,...args).first();
  need(row,'platform_forbidden');
  return {h,a,sql,args,email:row.email,actor:'institutional:'+a.id};
}
export async function listOwnerAdministrators(db,key,token){
  const s=await ownerScope(db,key,token);
  const r=await atomic(db,[
    db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),
    db.prepare("SELECT a.id,a.email,a.label,a.role,a.state,a.revision,a.enrollment_expires_at,f.state AS factor_state,f.setup_expires_at,(SELECT count(*) FROM institutional_sessions z WHERE z.account_id=a.id AND z.expires_at>unixepoch() AND z.account_revision=a.revision) AS live_sessions FROM institutional_accounts a LEFT JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE "+s.sql+" ORDER BY a.created_at,a.id LIMIT 1000").bind(...s.args)
  ]);
  need(r[0].results.length===1,'platform_forbidden');
  return {owner_account_id:s.a.id,session_expires_at:s.a.expires_at,items:r[1].results.map(x=>({...x,founding_owner:x.id===s.a.id})),roles:Object.fromEntries(Object.entries(scopes).map(([k,v])=>[k,[...v].sort()]))};
}
function plainAdminText(v,max){return typeof v==='string'&&v.trim()&&[...v.trim()].length<=max&&!/[\x00-\x1f\ud800-\udfff]/u.test(v);}
export async function changeOwnerAdministrator(db,key,token,d,ip){
  const s=await ownerScope(db,key,token);
  const action=d.action,issue=action==='issue',factor=action==='authorize',role=action==='role',reissue=action==='reissue',revoke=action==='revoke',profile=action==='profile';
  need(issue||factor||role||reissue||revoke||profile,'invalid_admin_change');
  need(plainAdminText(d.reason,120),'invalid_admin_change');
  if(issue||role)need(typeof d.role==='string'&&Object.hasOwn(scopes,d.role),'invalid_admin_change');
  if(issue)need(typeof d.email==='string'&&d.email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())&&!/[\x00-\x1f\ud800-\udfff]/u.test(d.email)&&plainAdminText(d.label,120),'invalid_admin_change');
  else need(typeof d.account_id==='string'&&/^[a-f0-9]{32}$/.test(d.account_id)&&Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=1&&d.expected_revision<Number.MAX_SAFE_INTEGER,'invalid_admin_change');
  if(profile)need(plainAdminText(d.label,120),'invalid_admin_change');
  const id=issue?randomId():d.account_id;
  need(profile?id===s.a.id:id!==s.a.id,'platform_forbidden'); // no self-delegation, self-demotion or self-revocation
  // All mutations require the owner's password plus a fresh, unreplayed TOTP.
  const a=await primary(db,s.email,d.password,ip);
  need(a.id===s.a.id&&a.revision===s.a.revision&&a.seed===s.a.seed&&a.factor_state==='confirmed','invalid_credentials');
  const seed=custody(key,a.id,a.seed),n=counterFor(seed,d.code,Math.floor(Date.now()/1000),a.last_counter);seed.fill(0);
  need(n!==null,'invalid_credentials');
  const auth=randomId(),audit=randomId(),raw=issue||reissue||factor?fresh():null;
  const authWitness="EXISTS(SELECT 1 FROM institutional_auth_events WHERE id=? AND account_id=? AND action='owner.admin.step_up')";
  const gate=s.sql+" AND "+authWitness,args=[...s.args,auth,a.id];
  // At most one fresh MFA counter wins: recheck the owner binding, the
  // session, password hash, encrypted factor and counter inside the batch.
  const steps=[
    db.prepare("INSERT INTO institutional_auth_events SELECT ?,?,'owner.admin.step_up',unixepoch() WHERE "+s.sql+" AND EXISTS(SELECT 1 FROM institutional_accounts z JOIN institutional_mfa_factors f ON z.id=f.account_id WHERE z.id=? AND z.password_hash=? AND z.revision=? AND hex(f.encrypted_seed)=? AND f.state='confirmed' AND f.last_counter<? AND ? BETWEEN CAST(unixepoch()/30 AS INTEGER)-1 AND CAST(unixepoch()/30 AS INTEGER)+1)").bind(auth,a.id,...s.args,a.id,a.stored,a.revision,a.seed,n,n),
    db.prepare("UPDATE institutional_mfa_factors SET last_counter=? WHERE account_id=? AND "+authWitness).bind(n,a.id,auth,a.id)
  ];
  let stmt,event;
  if(issue){
    stmt=db.prepare("INSERT INTO institutional_accounts SELECT ?,?,?,?,'pending_enrollment',NULL,?,unixepoch()+900,1,unixepoch() WHERE "+gate+" AND (SELECT COUNT(*) FROM institutional_accounts)<1000 ON CONFLICT(email) DO NOTHING RETURNING id,state,revision,enrollment_expires_at").bind(id,d.email.trim().toLowerCase(),d.label.trim(),d.role,sha(raw),...args);event='account.issue';
  }else if(reissue){
    stmt=db.prepare("UPDATE institutional_accounts SET enrollment_hash=?,enrollment_expires_at=unixepoch()+900,revision=revision+1 WHERE id=? AND revision=? AND state='pending_enrollment' AND "+gate+" RETURNING id,state,revision,enrollment_expires_at").bind(sha(raw),id,d.expected_revision,...args);event='account.reissue';
  }else if(factor){
    stmt=db.prepare("INSERT INTO institutional_mfa_factors SELECT id,'authorized',NULL,?,unixepoch()+600,NULL,-1 FROM institutional_accounts WHERE id=? AND revision=? AND state='pending_mfa' AND "+gate+" ON CONFLICT(account_id) DO UPDATE SET state='authorized',encrypted_seed=NULL,setup_hash=excluded.setup_hash,setup_expires_at=excluded.setup_expires_at,confirmed_at=NULL,last_counter=-1 WHERE institutional_mfa_factors.state<>'confirmed' AND institutional_mfa_factors.setup_expires_at<=unixepoch() RETURNING account_id AS id,setup_expires_at").bind(sha(raw),id,d.expected_revision,...args);event='factor.authorize';
   }else if(profile){
    stmt=db.prepare("UPDATE institutional_accounts SET label=?,revision=revision+1 WHERE id=? AND revision=? AND state='pending_mfa' AND label<>? AND "+gate+" RETURNING id,state,revision").bind(d.label.trim(),id,d.expected_revision,d.label.trim(),...args);event='account.profile_change';
  }else if(role){
    stmt=db.prepare("UPDATE institutional_accounts SET role=?,revision=revision+1 WHERE id=? AND revision=? AND state<>'disabled' AND role<>? AND "+gate+" RETURNING id,state,revision").bind(d.role,id,d.expected_revision,d.role,...args);event='account.role_change';
  }else{
    stmt=db.prepare("UPDATE institutional_accounts SET state='disabled',password_hash=NULL,enrollment_hash=NULL,enrollment_expires_at=NULL,revision=revision+1 WHERE id=? AND revision=? AND state<>'disabled' AND "+gate+" RETURNING id,state,revision").bind(id,d.expected_revision,...args);event='account.disable';
  }
  steps.push(stmt);
  if(factor){
    steps.push(db.prepare("INSERT INTO institutional_auth_events SELECT ?,?,?,unixepoch() WHERE changes()=1").bind(audit,id,event));
  }else{
    steps.push(db.prepare("INSERT INTO institutional_identity_events SELECT ?,id,?,?,revision,unixepoch() FROM institutional_accounts WHERE id=? AND changes()=1").bind(audit,s.actor,event,id));
  }
  steps.push(db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,?,?,?,unixepoch() WHERE changes()=1").bind(s.actor,event,id,d.reason.trim()));
  if(role||revoke||profile){
    const witness="EXISTS(SELECT 1 FROM institutional_identity_events WHERE id=? AND account_id=?)";
    steps.push(db.prepare("DELETE FROM institutional_sessions WHERE account_id=? AND "+witness).bind(id,audit,id));
    if(revoke)steps.push(db.prepare("DELETE FROM institutional_mfa_factors WHERE account_id=? AND "+witness).bind(id,audit,id));
  }
  const r=await atomic(db,steps);
  need(r[0].meta.changes===1,'invalid_credentials');
  need(r[2].results.length===1,'platform_forbidden_or_stale');
  return {...r[2].results[0],action,event, ...(issue||reissue?{enrollment:raw}:factor?{authorization:raw}:{}),production_authorized:false};
}
