// Native D1 service rule configuration. Scheduling remains closed until the
// booking and walk-in command paths enforce these rules transactionally.
import {AUTH,GUARD,atomic,hashToken,requireId,randomId} from './commercial-d1.mjs';
const integer=(x,lo,hi)=>Number.isSafeInteger(x)&&x>=lo&&x<=hi;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
export function validateServiceRule(d){
 if(!exact(d,['entry_id','timezone','mode','duration','buffer_before','buffer_after','windows','closed_dates','expected_revision']))throw Error('invalid_service_rule');
 requireId(d.entry_id);
 if(!['appointment','walk_in','hybrid','mobile'].includes(d.mode))throw Error('invalid_service_rule');
 if(typeof d.timezone!=='string'||d.timezone.length>100||!Intl.supportedValuesOf('timeZone').includes(d.timezone)&&d.timezone!=='UTC')throw Error('invalid_timezone');
 if(!integer(d.duration,5,480)||!integer(d.buffer_before,0,120)||!integer(d.buffer_after,0,120)||!integer(d.expected_revision,0,2147483647))throw Error('invalid_service_rule');
 if(!Array.isArray(d.windows)||d.windows.length>56)throw Error('invalid_service_rule');
 const windows=d.windows.map(w=>{if(!exact(w,['day','start_minute','end_minute'])||!integer(w.day,0,6)||!integer(w.start_minute,0,1439)||!integer(w.end_minute,w.start_minute+1,1440))throw Error('invalid_service_rule');return w;}).sort((a,b)=>a.day-b.day||a.start_minute-b.start_minute);
 for(let i=1;i<windows.length;i++)if(windows[i].day===windows[i-1].day&&windows[i].start_minute<windows[i-1].end_minute)throw Error('overlapping_windows');
 if(!Array.isArray(d.closed_dates)||d.closed_dates.length>100)throw Error('invalid_service_rule');
 const closed=[...new Set(d.closed_dates.map(x=>{if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x)||!Number.isFinite(Date.parse(x))||new Date(x).toISOString().slice(0,10)!==x)throw Error('invalid_service_rule');return x;}))].sort();
 return {windows:JSON.stringify(windows),closed:JSON.stringify(closed)};
}
const view=x=>x?{...x,windows:JSON.parse(x.windows),closed_dates:JSON.parse(x.closed_dates)}:{configured:false,revision:0};
export async function serviceRule(db,token,b,r,d=null){
 requireId(b);requireId(r);const hash=await hashToken(token);
 // Read authorization and the rule in the same D1 transaction. Never perform
 // an unscoped read after checking a session in a separate request.
 const scope="SELECT r.catalogue_id FROM booking_resources r WHERE r.business_id=? AND r.id=? AND r.kind='appointment' AND EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=r.business_id) AND EXISTS("+AUTH+")";
 const reads=await atomic(db,[
  db.prepare(scope).bind(b,r,b,hash),
  db.prepare("SELECT s.* FROM pcom_service_rules s WHERE s.business_id=? AND s.resource_id=? AND EXISTS("+scope+")").bind(b,r,b,r,b,hash)
 ]);
 if(reads[0].results.length!==1)throw Error('not_found');
 const old=reads[1].results[0];
 if(d===null)return view(old);
 const v=validateServiceRule(d);
 if((old?.revision??0)!==d.expected_revision)throw Error('service_rule_changed');
 if(old&&old.entry_id!==d.entry_id)throw Error('service_binding_immutable');
 const audit=randomId();
 // Insert the authorization witness FIRST. A losing same-revision writer
 // must not create an audit row merely because the winner reached that revision.
 // The witness is possible only for a live scoped actor, matching entry and CAS.
 const witness="EXISTS(SELECT 1 FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=? AND a.action='pcom.service.configure')";
 const rows=await atomic(db,[
  db.prepare("INSERT INTO identity_audit(id,business_id,actor_id,action,target_id,created_at) SELECT ?,r.business_id,a.user_id,'pcom.service.configure',r.id,unixepoch() FROM booking_resources r JOIN ("+AUTH+") a WHERE r.business_id=? AND r.id=? AND r.kind='appointment' AND EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=r.business_id) AND EXISTS(SELECT 1 FROM catalogue_entries e WHERE e.business_id=r.business_id AND e.catalogue_id=r.catalogue_id AND e.id=? AND e.kind='service') AND COALESCE((SELECT revision FROM pcom_service_rules s WHERE s.business_id=r.business_id AND s.resource_id=r.id),0)=? AND NOT EXISTS(SELECT 1 FROM pcom_service_rules s WHERE s.business_id=r.business_id AND s.resource_id=r.id AND s.entry_id<>?)").bind(audit,b,hash,b,r,d.entry_id,d.expected_revision,d.entry_id),
  db.prepare("INSERT INTO pcom_service_rules(business_id,resource_id,entry_id,timezone,mode,duration,buffer_before,buffer_after,windows,closed_dates,revision) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE "+witness+" ON CONFLICT(business_id,resource_id) DO UPDATE SET timezone=excluded.timezone,mode=excluded.mode,duration=excluded.duration,buffer_before=excluded.buffer_before,buffer_after=excluded.buffer_after,windows=excluded.windows,closed_dates=excluded.closed_dates,revision=excluded.revision RETURNING *").bind(b,r,d.entry_id,d.timezone,d.mode,d.duration,d.buffer_before,d.buffer_after,v.windows,v.closed,d.expected_revision+1,audit,b,r)
 ]);
 if(rows[1].results.length!==1)throw Error('service_rule_changed');
 return view(rows[1].results[0]);
}
