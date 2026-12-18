// Durable expiry jobs; only the isolated trusted runner can claim/execute.
// No arbitrary handlers, client clock, network effects or system user.
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
const kind='inventory.expire_branch',integer=(n,l,h)=>Number.isSafeInteger(n)&&n>=l&&n<=h;
function need(x,code='expiry_job_unavailable'){if(!x)throw Error(code);}
function local(environment){need(environment==='test','isolated_expiry_runner_required');}
export async function enqueueExpiryJob(db,t,b,branch,limit=100){
 requireId(b);requireId(branch);need(integer(limit,1,100),'invalid_request');
 const h=await hashToken(t),id=randomId();
 const payload="json_object('actor',a.user_id,'branch',br.id,'business',br.business_id,'limit',?)";
 const from=" FROM branches br JOIN ("+AUTH+") a WHERE br.business_id=? AND br.id=?";
 const args=[limit,b,h,b,branch];
 const r=await atomic(db,[
 db.prepare("INSERT INTO jobs(id,kind,payload,state,available_at,created_at) SELECT ?,'"+kind+"',"+payload+",'queued',unixepoch(),unixepoch()"+from+" AND NOT EXISTS(SELECT 1 FROM jobs j WHERE j.kind='"+kind+"' AND j.state IN ('queued','running') AND j.payload=json_object('actor',a.user_id,'branch',br.id,'business',br.business_id,'limit',?)) AND (SELECT COUNT(*) FROM jobs WHERE kind='"+kind+"' AND state IN ('queued','running'))<1000").bind(id,...args,limit),
 db.prepare("SELECT j.id FROM jobs j JOIN (SELECT "+payload+" payload"+from+") x ON x.payload=j.payload WHERE j.kind='"+kind+"' AND j.state IN ('queued','running') ORDER BY j.created_at,j.id LIMIT 1").bind(...args)
 ]);const row=r[1].results[0];need(row);return {job_id:row.id,deduplicated:row.id!==id};
}
export async function claimExpiryJob(db,environment,leaseSeconds=30){
 local(environment);need(integer(leaseSeconds,1,300),'invalid_request');
 const lease=randomId(),ready="((state='queued' AND available_at<=unixepoch()) OR (state='running' AND lease_until<=unixepoch()))";
 const r=await atomic(db,[
 db.prepare("UPDATE jobs SET state='dead',lease_until=NULL,lease_token=NULL,last_error='attempt limit' WHERE id IN (SELECT id FROM jobs WHERE kind=? AND attempts>=3 AND (state='queued' OR (state='running' AND lease_until<=unixepoch())) AND "+GUARD+" ORDER BY created_at,id LIMIT 32)").bind(kind),
 db.prepare("UPDATE jobs SET state='running',attempts=attempts+1,lease_until=unixepoch()+?,lease_token=? WHERE id=(SELECT id FROM jobs WHERE kind=? AND attempts<3 AND "+ready+" AND "+GUARD+" ORDER BY created_at,id LIMIT 1) RETURNING id,lease_token").bind(leaseSeconds,lease,kind)
 ]);return r[1].results[0]??null;
}
async function fail(db,job){
 const r=await db.prepare("UPDATE jobs SET state=CASE WHEN attempts>=3 THEN 'dead' ELSE 'queued' END,available_at=unixepoch()+CASE attempts WHEN 1 THEN 2 WHEN 2 THEN 4 ELSE 8 END,lease_until=NULL,lease_token=NULL,last_error='handler failed' WHERE id=? AND kind=? AND state='running' AND lease_token=? AND lease_until>unixepoch() AND "+GUARD).bind(job.id,kind,job.lease_token).run();return r.meta.changes===1?'failed':'lease_lost';
}
export async function executeExpiryJob(db,environment,job){
 local(environment);requireId(job?.id);requireId(job?.lease_token);
 const row=await db.prepare("SELECT payload FROM jobs WHERE id=? AND kind=? AND state='running' AND lease_token=? AND lease_until>unixepoch() AND "+GUARD).bind(job.id,kind,job.lease_token).first();
 if(!row)return 'lease_lost';
 let p;
 try{need(typeof row.payload==='string'&&row.payload.length<=4096);p=JSON.parse(row.payload);need(p&&Object.keys(p).sort().join(',')==='actor,branch,business,limit');for(const v of [p.actor,p.branch,p.business])requireId(v);need(integer(p.limit,1,100));}catch{return fail(db,job);}
 const a=randomId(),reason='authorized expiry job '+job.id+' '+job.lease_token;
 const w="EXISTS(SELECT 1 FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=?)";
 try{
 const r=await atomic(db,[
 db.prepare("INSERT INTO identity_audit SELECT ?,br.business_id,m.user_id,'inventory.expiry_job',?,unixepoch() FROM branches br JOIN memberships m ON m.business_id=br.business_id JOIN jobs j ON j.id=? WHERE br.business_id=? AND br.id=? AND m.user_id=? AND m.role IN ('owner','manager') AND j.kind=? AND j.payload=? AND j.state='running' AND j.lease_token=? AND j.lease_until>unixepoch() AND "+GUARD).bind(a,job.id,job.id,p.business,p.branch,p.actor,kind,row.payload,job.lease_token),
 db.prepare("UPDATE jobs SET state='done',available_at=unixepoch(),lease_until=NULL,lease_token=NULL,last_error=NULL WHERE id=? AND state='running' AND lease_token=? AND "+w).bind(job.id,job.lease_token,a,p.business,job.id),
 db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) SELECT r.business_id,r.branch_id,r.item_id,a.actor_id,'expire',0,s.on_hand,r.id,?,a.created_at FROM inventory_reservations r JOIN inventory_stock s ON s.business_id=r.business_id AND s.branch_id=r.branch_id AND s.item_id=r.item_id JOIN identity_audit a ON a.id=? AND a.business_id=r.business_id AND a.target_id=? WHERE r.business_id=? AND r.branch_id=? AND r.state='held' AND r.expires_at<=a.created_at ORDER BY r.expires_at,r.id LIMIT ?").bind(reason,a,job.id,p.business,p.branch,p.limit),
 db.prepare("UPDATE inventory_stock SET revision=revision+1 WHERE business_id=? AND branch_id=? AND "+w+" AND item_id IN (SELECT item_id FROM inventory_events WHERE business_id=? AND branch_id=? AND action='expire' AND reason=?)").bind(p.business,p.branch,a,p.business,job.id,p.business,p.branch,reason),
 db.prepare("UPDATE inventory_reservations SET state='expired' WHERE business_id=? AND branch_id=? AND state='held' AND "+w+" AND id IN (SELECT reservation_id FROM inventory_events WHERE business_id=? AND branch_id=? AND action='expire' AND reason=?)").bind(p.business,p.branch,a,p.business,job.id,p.business,p.branch,reason)
 ]);if(r[1].meta.changes===1)return 'completed';
 }catch(e){return fail(db,job);}
 return fail(db,job);
}
export async function runExpiryTick(db,environment,{maxJobs=10,leaseSeconds=30}={}){
 local(environment);need(integer(maxJobs,1,10),'invalid_request');const outcomes=[];
 for(let i=0;i<maxJobs;i++){const job=await claimExpiryJob(db,environment,leaseSeconds);if(!job)break;outcomes.push(await executeExpiryJob(db,environment,job));}
 return {processed:outcomes.length,outcomes};
}
