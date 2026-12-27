// TCDC-PRODUCTION-FINAL-R02: platform capacity protection. Application-level safety ceilings only; they are NOT a Cloudflare billing cap.
// Usage counters live in capacity_usage (migration 0047, trigger-maintained, O(1) to read). Ceilings and thresholds are runtime configuration.
// Enforcement is a predicate inside the same conditional INSERT that creates the resource, so concurrent requests cannot both pass the ceiling
// (D1 serializes writes). Existing data, public browsing, orders, tracking, archival and media cleanup are never blocked by a ceiling.
import {atomic} from './commercial-d1.mjs';
const need=(ok,code)=>{if(!ok)throw Error(code);};
import {namedGovernanceScope} from './institutional-mfa-d1.mjs';

export const CAPACITY_DEFAULTS=Object.freeze({profiles:1000,entries:10000,media_bytes:2*1024**3,warn:70,critical:85,restrict:95,business_media_percent:10,database_bytes:367001600,media_db_share_percent:70});
const NAMES={profiles:'TCDC_CAPACITY_PROFILES',entries:'TCDC_CAPACITY_ENTRIES',media_bytes:'TCDC_CAPACITY_MEDIA_BYTES',warn:'TCDC_CAPACITY_WARN_PERCENT',critical:'TCDC_CAPACITY_CRITICAL_PERCENT',restrict:'TCDC_CAPACITY_RESTRICT_PERCENT',business_media_percent:'TCDC_CAPACITY_BUSINESS_MEDIA_PERCENT',database_bytes:'TCDC_CAPACITY_DATABASE_BYTES',media_db_share_percent:'TCDC_CAPACITY_MEDIA_DB_SHARE_PERCENT'};
const RESOURCES=['profiles','entries','media_bytes','d1_media_bytes'];
const COUNTED=['profiles','entries','media_bytes'];  // configurable ceilings; d1_media_bytes derives from the D1 operational ceiling

// Unset values use the Owner-approved defaults. A value that is set but invalid fails closed at start-up instead of silently disabling protection.
export function parseCapacity(env={}){
 const out={...CAPACITY_DEFAULTS};
 for(const [key,name] of Object.entries(NAMES)){
  const raw=env[name];if(raw===undefined||raw==='')continue;
  need(typeof raw==='string'&&/^[0-9]{1,15}$/.test(raw),'capacity_configuration_invalid');
  const n=Number(raw);out[key]=n;
 }
 for(const r of COUNTED)need(Number.isSafeInteger(out[r])&&out[r]>=1&&out[r]<=1e13,'capacity_configuration_invalid');
 need(out.business_media_percent>=1&&out.business_media_percent<=100&&out.media_db_share_percent>=1&&out.media_db_share_percent<=100&&Number.isSafeInteger(out.database_bytes)&&out.database_bytes>=1048576,'capacity_configuration_invalid');
 need(out.warn>=1&&out.warn<out.critical&&out.critical<out.restrict&&out.restrict<=100,'capacity_configuration_invalid');
 return Object.freeze(out);
}

// Configuration is attached to the database handle, so test fixtures never leak settings into one another.
const BOUND=new WeakMap();
export const bindCapacity=(db,cfg)=>{BOUND.set(db,cfg);return cfg;};
export const capacityOf=db=>BOUND.get(db)??CAPACITY_DEFAULTS;
// R03B: new media is canonical in R2, so the 2 GB aggregate media ceiling (media_bytes) is independent of D1. Media still resident in D1 (every image created
// before R2 custody, or when no R2 binding is present) is additionally limited to a share of the D1 operational ceiling (default 350 MB, Owner-approved
// initial value, configurable; verify against the plan's real per-database limit before raising it).
export const ceilingOf=(cfg,r)=>r==='d1_media_bytes'?Math.floor(cfg.database_bytes*cfg.media_db_share_percent/100):cfg[r];
const restrictAt=(cfg,r)=>Math.floor(ceilingOf(cfg,r)*cfg.restrict/100);

const USED=r=>"(SELECT used FROM capacity_usage WHERE resource='"+r+"')";
// SQL fragments for resource-consuming inserts. Each returns {sql,args}; args are bound in order after the caller's own parameters.
export const profileRoom=db=>({sql:USED('profiles')+"<?",args:[restrictAt(capacityOf(db),'profiles')]});
export const entryRoom=db=>({sql:USED('entries')+"<?",args:[restrictAt(capacityOf(db),'entries')]});
export const mediaRoom=(db,bytesSql,toD1=false)=>({sql:USED('media_bytes')+"+("+bytesSql+")<=?"+(toD1?" AND "+USED('d1_media_bytes')+"+("+bytesSql+")<=?":''),args:[restrictAt(capacityOf(db),'media_bytes'),...(toD1?[restrictAt(capacityOf(db),'d1_media_bytes')]:[])]});
export const BIZ_MEDIA_USED=b=>"(COALESCE((SELECT SUM(CASE WHEN length(png)=1 THEN 0 ELSE length(png) END) FROM product_media_objects WHERE business_id="+b+"),0)+COALESCE((SELECT SUM(size_bytes) FROM product_media_r2 WHERE business_id="+b+"),0))";
// Share of the media ceiling one business may hold: fairness guard so a single tenant cannot consume the platform allowance.
export const businessMediaRoom=(db,b,bytesSql)=>({sql:BIZ_MEDIA_USED(b)+"+("+bytesSql+")<=?",args:[Math.floor(ceilingOf(capacityOf(db),'media_bytes')*capacityOf(db).business_media_percent/100)]});

const level=(used,ceiling,cfg)=>{const p=ceiling?used*100/ceiling:0;return p>=cfg.restrict?'restricted':p>=cfg.critical?'critical':p>=cfg.warn?'warning':'ok';};
export const shapeUsage=(rows,cfg)=>Object.fromEntries(RESOURCES.map(r=>{
 const used=rows.find(x=>x.resource===r)?.used??0,ceiling=ceilingOf(cfg,r);
 return [r,{used,ceiling,configured_ceiling:cfg[r],percent:Math.round(used*1000/ceiling)/10,restrict_new_at:restrictAt(cfg,r),level:level(used,ceiling,cfg)}];
}));

// Merchant-facing refusal. Used only after a conditional insert wrote nothing, to tell "at capacity" from other refusals.
export async function assertNotRestricted(db,resource,incoming=0){
 const cfg=capacityOf(db),row=await db.prepare("SELECT used FROM capacity_usage WHERE resource=?").bind(resource).first();
 const used=row?.used??0,limit=restrictAt(cfg,resource);
 if(resource==='media_bytes'||resource==='d1_media_bytes'?used+incoming>limit:used>=limit)throw Error('capacity_restricted');
}
// Audit a refusal (at most one event per resource per hour, so abuse cannot amplify writes). actor is a fixed system label; no personal data.
export const refusalAudit=(db,resource)=>db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT 'system:capacity','capacity.restricted',?,?,unixepoch() WHERE NOT EXISTS(SELECT 1 FROM platform_events WHERE action='capacity.restricted' AND target=? AND created_at>unixepoch()-3600)").bind(resource,'New '+resource+' creation refused at the configured restriction threshold',resource);
export async function refuse(db,resource){try{await refusalAudit(db,resource).run();}catch{}throw Error('capacity_restricted');}

const AUTH_FAIL='platform_authentication_required';
// Operator/auditor read of current usage, thresholds and the live database size. Records a level event (hourly de-duplicated) when above 'ok'.
export async function capacitySnapshot(db,key,token){
 const s=await namedGovernanceScope(db,key,token,'overview.read'),cfg=capacityOf(db);
 const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare("SELECT resource,used FROM capacity_usage WHERE "+s.sql).bind(...s.args)]);
 need(r[0].results.length===1,AUTH_FAIL);
 const usage=shapeUsage(r[1].results,cfg),worst=RESOURCES.map(x=>usage[x].level).reduce((a,b)=>['ok','warning','critical','restricted'].indexOf(b)>['ok','warning','critical','restricted'].indexOf(a)?b:a,'ok');
 const events=RESOURCES.filter(x=>usage[x].level!=='ok').map(x=>db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT 'system:capacity',?,?,?,unixepoch() WHERE NOT EXISTS(SELECT 1 FROM platform_events WHERE action=? AND target=? AND created_at>unixepoch()-3600)").bind('capacity.level.'+usage[x].level,x,x+' usage '+usage[x].percent+'% of configured ceiling','capacity.level.'+usage[x].level,x));
 if(events.length)await atomic(db,events);
 return {usage,level:worst,thresholds:{warn:cfg.warn,critical:cfg.critical,restrict:cfg.restrict},
  database_size_bytes:r[1].meta?.size_after??null,database_size_limit_bytes:cfg.database_bytes,database_size_level:r[1].meta?.size_after==null?null:level(r[1].meta.size_after,cfg.database_bytes,cfg),enforcement:'application_level_not_a_billing_cap',billing_live:false,price:null};
}
// Recompute usage from authoritative rows and repair any counter drift atomically with an audit event. Operator only.
export async function reconcileCapacity(db,key,token){
 const s=await namedGovernanceScope(db,key,token,'pcom.write');
 const actual="SELECT 'profiles' resource,COUNT(*) used FROM pcom_profiles UNION ALL SELECT 'entries',COUNT(*) FROM catalogue_entries e WHERE NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id AND x.state='archived') UNION ALL SELECT 'media_bytes',COALESCE((SELECT SUM(CASE WHEN length(png)=1 THEN 0 ELSE length(png) END) FROM product_media_objects),0)+COALESCE((SELECT SUM(size_bytes) FROM product_media_r2),0) UNION ALL SELECT 'd1_media_bytes',COALESCE(SUM(CASE WHEN length(png)=1 THEN 0 ELSE length(png) END),0) FROM product_media_objects";
 const before=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare("SELECT c.resource,c.used counted,a.used actual FROM capacity_usage c JOIN ("+actual+") a ON a.resource=c.resource WHERE "+s.sql).bind(...s.args)]);
 need(before[0].results.length===1,AUTH_FAIL);
 const drift=before[1].results.filter(x=>x.counted!==x.actual);
 if(drift.length)await atomic(db,[
  ...drift.map(x=>db.prepare("UPDATE capacity_usage SET used=? WHERE resource=? AND "+s.sql).bind(x.actual,x.resource,...s.args)),
  ...drift.map(x=>db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT 'system:capacity','capacity.reconcile',?,?,unixepoch() WHERE "+s.sql).bind(x.resource,'Counter '+x.counted+' repaired to '+x.actual,...s.args))
 ]);
 return {checked:before[1].results.length,drift:drift.map(x=>({resource:x.resource,counted:x.counted,actual:x.actual})),repaired:drift.length};
}

// Application-level guard on the real D1 size. D1 reports the size after every statement; one cheap read (0 rows) refreshes it, cached per isolate for 30 s.
// Non-atomic by nature (it is advisory about a quantity the app cannot lock), so it fails open when the size is unknown and only restricts NEW resource creation
// once the size reaches the restriction threshold of the operational ceiling; reads, orders, archival and cleanup never call it.
const SIZE=new WeakMap();
export async function assertDatabaseRoom(db){
 const cfg=capacityOf(db),now=Date.now(),c=SIZE.get(db);let size=c&&now-c.at<30000?c.size:undefined;
 if(size===undefined){try{const r=await db.prepare("SELECT 1 n").run();size=r?.meta?.size_after??null;}catch{size=null;}SIZE.set(db,{at:now,size});}
 if(typeof size==='number'&&size*100>=cfg.database_bytes*cfg.restrict)await refuse(db,'database_bytes');
}
