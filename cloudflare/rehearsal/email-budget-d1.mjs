// TCDC-EMAIL-01: abuse and free-plan protection for provider email. Only active when the mailer is the real provider (mode 'provider').
// Resend free plan: 100 emails/day, 3,000/month (shared with anything else on the same Resend account). Durable accounting reuses the immutable
// account_security_events rows written when a verification or recovery challenge is issued (no migration; the event list is frozen), so counts survive
// restarts and are exact for challenge email. Security notices have no event row: they are bounded by priority (skipped before challenge email is
// at risk) and by the existing rate limiter. Priority: recovery > verification > notices.
import {limitRequests as limit} from './identity-d1.mjs';
export const DAILY={notice:40,verify:60,recovery:80};      // of 100/day
export const MONTHLY={notice:2000,verify:2400,recovery:2700};   // of 3,000/month
export const PER_ACCOUNT_DAILY=6;                           // challenge emails to one account per 24 h (mailbomb protection)
const CHALLENGES="event IN ('verification_requested','recovery_requested') AND delivery='provider'";
export async function emailAllowed(db,kind,userId){
  const r=await db.prepare("SELECT (SELECT COUNT(*) FROM account_security_events WHERE "+CHALLENGES+" AND created_at>unixepoch()-86400) d,(SELECT COUNT(*) FROM account_security_events WHERE "+CHALLENGES+" AND created_at>unixepoch()-2592000) m,(SELECT COUNT(*) FROM account_security_events WHERE "+CHALLENGES+" AND user_id=? AND created_at>unixepoch()-86400) u").bind(userId??'').first();
  if(!r||!DAILY[kind])return false;
  if(r.d>=DAILY[kind]||r.m>=MONTHLY[kind])return false;
  if(kind!=='notice'&&userId&&r.u>=PER_ACCOUNT_DAILY)return false;
  return true;
}
// Notices additionally pass two small limiters (best effort; the cap above is the durable guard).
// One notice per kind per account per 15 minutes; at most 10 notices per 15 minutes platform-wide (<= ~960/day by this limiter alone; the
// 100/day Resend plan limit is enforced by the provider with a 429, which the mailer reports as provider_rate_limited and never retries).
export async function noticeAllowed(db,userId,sha,purpose){
  try{await limit(db,'notice-global',10);await limit(db,'notice-account:'+sha(userId+':'+purpose),1);}catch{return false;}
  return emailAllowed(db,'notice',userId);
}
