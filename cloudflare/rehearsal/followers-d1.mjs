// Business Link R02 (provisional): anonymous, opt-in follower counter. The browser keeps a random key; only its SHA-256 is stored per business.
// No account, contact detail, IP address or name is stored, nothing is sent to followers, and the count is an aggregate shown to owner/manager only.
import {createHash} from 'node:crypto';
import {GUARD,atomic} from './commercial-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
import {PUBLIC_PERSONAL_STOREFRONT} from './catalogue-authoring-d1.mjs';
const need=(ok,code)=>{if(!ok)throw Error(code);};
function parse(d){
 need(d&&typeof d.business_id==='string'&&/^[a-f0-9]{32}$/.test(d.business_id)&&typeof d.key==='string'&&/^[a-f0-9]{64}$/.test(d.key),'invalid_follow');
 return {b:d.business_id,h:createHash('sha256').update('follow:'+d.key).digest('hex')};
}
// A new follow needs the SAME eligibility as the public personal storefront (bound, published, profile publication on, product guard), so revocation,
// withdrawal or suspension stops new follows at once. A retry of an existing key never reaches the INSERT (NOT EXISTS), so it stays idempotent even at
// the 100,000 cap, where the BEFORE INSERT trigger would otherwise abort it. The trigger remains the atomic ceiling for concurrent new keys.
export async function followBusiness(db,d,ip){
 const {b,h}=parse(d);await limitRequests(db,'follow:'+trustedOrigin(ip),30);
 let r;
 try{
  r=await atomic(db,[
   db.prepare("INSERT INTO business_followers SELECT ?,?,unixepoch() WHERE NOT EXISTS(SELECT 1 FROM business_followers f WHERE f.business_id=? AND f.key_hash=?) AND "+PUBLIC_PERSONAL_STOREFRONT).bind(b,h,b,h,b),
   db.prepare("SELECT 1 ok FROM business_followers WHERE business_id=? AND key_hash=? AND "+PUBLIC_PERSONAL_STOREFRONT).bind(b,h,b)
  ]);
 }catch(e){if(/follower limit/.test(String(e?.message)+String(e?.cause?.message??'')))throw Error('follower_limit');throw e;}
 // An existing follower is only confirmed while the storefront is still public; otherwise the holder is told the page is unavailable (and may still unfollow).
 need(r[1].results.length===1,'follow_unavailable');
 return {following:true,message:'You follow this business on this browser. Nothing is sent to you.'};
}
export async function unfollowBusiness(db,d,ip){
 const {b,h}=parse(d);await limitRequests(db,'follow:'+trustedOrigin(ip),30);
 await atomic(db,[db.prepare("DELETE FROM business_followers WHERE business_id=? AND key_hash=?").bind(b,h)]);
 return {following:false};
}
