// LOCAL REHEARSAL ONLY. Not imported by Worker; no route, cron, credential or remote client.
// Owner must separately authorize any real cleanup. Default is a bounded, aggregate dry run.
import {FOLLOW_EXPIRES} from '../cloudflare/rehearsal/followers-d1.mjs';
import {GUARD,atomic} from '../cloudflare/rehearsal/commercial-d1.mjs';
export async function rehearseFollowerExpiry(db,{business,limit=100,execute=false}={}){
 if(!/^[a-f0-9]{32}$/.test(business??'')||!Number.isInteger(limit)||limit<1||limit>1000||typeof execute!=='boolean')throw Error('invalid_expiry_rehearsal');
 const expired="business_id=? AND "+FOLLOW_EXPIRES+"<=unixepoch() AND "+GUARD;
 const select="SELECT key_hash FROM business_followers WHERE "+expired+" ORDER BY created_at,key_hash LIMIT ?";
 if(!execute){const r=await db.prepare("SELECT COUNT(*) n FROM ("+select+")").bind(business,limit).first();return {eligible:r.n,deleted:0,executed:false};}
 // Recheck expiry and scope in the delete; write only aggregate count, atomically, to existing append-only audit.
 const r=await atomic(db,[
  db.prepare("DELETE FROM business_followers WHERE "+expired+" AND key_hash IN ("+select+")").bind(business,business,limit),
  db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT 'system:follower-expiry-rehearsal','followers.expiry.rehearsal',?,'Expired follower records removed: '||changes(),unixepoch() WHERE changes()>0").bind(business)
 ]);
 return {deleted:r[0].meta.changes,executed:true};
}
