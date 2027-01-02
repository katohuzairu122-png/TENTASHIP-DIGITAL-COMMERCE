// Business Link R02 (provisional): anonymous, opt-in follower counter. The browser keeps a random key; only its SHA-256 is stored per business.
// No account, contact detail, IP address or name is stored, nothing is sent to followers, and the count is an aggregate shown to owner/manager only.
import {createHash} from 'node:crypto';
import {GUARD,atomic} from './commercial-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
const need=(ok,code)=>{if(!ok)throw Error(code);};
const PUBLISHED="EXISTS(SELECT 1 FROM catalogues c WHERE c.business_id=? AND c.status='published' AND c.public_version IS NOT NULL)";
function parse(d){
 need(d&&typeof d.business_id==='string'&&/^[a-f0-9]{32}$/.test(d.business_id)&&typeof d.key==='string'&&/^[a-f0-9]{64}$/.test(d.key),'invalid_follow');
 return {b:d.business_id,h:createHash('sha256').update('follow:'+d.key).digest('hex')};
}
export async function followBusiness(db,d,ip){
 const {b,h}=parse(d);await limitRequests(db,'follow:'+trustedOrigin(ip),30);
 const r=await atomic(db,[
  db.prepare("INSERT OR IGNORE INTO business_followers SELECT ?,?,unixepoch() WHERE "+GUARD+" AND "+PUBLISHED).bind(b,h,b),
  db.prepare("SELECT 1 ok FROM business_followers WHERE business_id=? AND key_hash=?").bind(b,h)
 ]);
 need(r[1].results.length===1,'follow_unavailable');
 return {following:true,message:'You follow this business on this browser. Nothing is sent to you.'};
}
export async function unfollowBusiness(db,d,ip){
 const {b,h}=parse(d);await limitRequests(db,'follow:'+trustedOrigin(ip),30);
 await atomic(db,[db.prepare("DELETE FROM business_followers WHERE business_id=? AND key_hash=?").bind(b,h)]);
 return {following:false};
}
