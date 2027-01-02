// Business Link R02: anonymous, opt-in follower counter. The browser keeps a random key; only its SHA-256 is stored per business.
import {createHash} from 'node:crypto';
import {atomic} from './commercial-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
import {PUBLIC_PERSONAL_STOREFRONT} from './catalogue-authoring-d1.mjs';
// UTC calendar months; SQLite's default leap-day rollover is March 1. At equality the consent has expired.
export const FOLLOW_EXPIRES="unixepoch(created_at,'unixepoch','+24 months')";
const need=(ok,code)=>{if(!ok)throw Error(code);};
function parse(d){
 need(d&&typeof d.business_id==='string'&&/^[a-f0-9]{32}$/.test(d.business_id)&&typeof d.key==='string'&&/^[a-f0-9]{64}$/.test(d.key),'invalid_follow');
 return {b:d.business_id,h:createHash('sha256').update('follow:'+d.key).digest('hex')};
}
const throttle=(db,ip)=>limitRequests(db,'follow:'+trustedOrigin(ip),30);
const scope="business_id=? AND key_hash=?";
const result=(db,b,h,publicOnly=false)=>db.prepare("SELECT created_at,"+FOLLOW_EXPIRES+" expires_at,CASE WHEN "+FOLLOW_EXPIRES+">unixepoch() THEN 'active' ELSE 'expired' END state FROM business_followers WHERE "+scope+(publicOnly?" AND "+PUBLIC_PERSONAL_STOREFRONT:"")).bind(b,h,...(publicOnly?[b]:[]));
function state(row){return row?{following:row.state==='active',state:row.state,created_at:row.created_at,expires_at:row.expires_at}:{following:false,state:'missing'};}
function confirmed(r){
 need(r,'follow_unavailable');
 need(r.state==='active','follow_expired');
 return {...state(r),message:'You follow this business on this browser. Nothing is sent to you.'};
}
function capError(e){if(/follower limit/.test(String(e?.message)+String(e?.cause?.message??'')))throw Error('follower_limit');throw e;}
// A new follow requires public-storefront eligibility. An ordinary retry is never renewal.
export async function followBusiness(db,d,ip){
 const {b,h}=parse(d);await throttle(db,ip);
 let r;
 try{
  r=await atomic(db,[
   db.prepare("INSERT INTO business_followers SELECT ?,?,unixepoch() WHERE NOT EXISTS(SELECT 1 FROM business_followers f WHERE f.business_id=? AND f.key_hash=?) AND "+PUBLIC_PERSONAL_STOREFRONT).bind(b,h,b,h,b),
   result(db,b,h,true)
  ]);
 }catch(e){capError(e);}
 return confirmed(r[1].results[0]);
}
// Read-only holder status; no public listing, consent creation or renewal. Missing/unknown keys are indistinguishable.
export async function followStatus(db,d,ip){
 const {b,h}=parse(d);await throttle(db,ip);
 return state(await result(db,b,h).first());
}
// Explicit renewal of a specific expired consent. DELETE and conditional INSERT are one atomic batch;
// neither repeated requests nor a stale renewal of a different consent period can move its timestamp.
export async function renewFollow(db,d,ip){
 const {b,h}=parse(d);need(Number.isSafeInteger(d.expected_created_at)&&d.expected_created_at>0,'invalid_follow');await throttle(db,ip);
 let r;
 try{
  r=await atomic(db,[
   db.prepare("DELETE FROM business_followers WHERE "+scope+" AND created_at=? AND "+FOLLOW_EXPIRES+"<=unixepoch() AND "+PUBLIC_PERSONAL_STOREFRONT).bind(b,h,d.expected_created_at,b),
   db.prepare("INSERT INTO business_followers SELECT ?,?,unixepoch() WHERE changes()=1 AND "+PUBLIC_PERSONAL_STOREFRONT).bind(b,h,b),
   result(db,b,h,true)
  ]);
 }catch(e){capError(e);}
 return confirmed(r[2].results[0]);
}
export async function unfollowBusiness(db,d,ip){
 const {b,h}=parse(d);await throttle(db,ip);
 await atomic(db,[db.prepare("DELETE FROM business_followers WHERE "+scope).bind(b,h)]);
 return {following:false};
}
