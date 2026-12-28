// TCDC-EMAIL-01-R01: privacy-safe delivery diagnostics (migration 0049). A send attempt ends in exactly one CLOSED outcome code; no address, token,
// provider response or secret is ever stored. The same codes drive (a) the plain-language state an account holder sees about THEIR OWN verification
// email and (b) an aggregate-only operator summary.
import {GUARD,atomic} from './commercial-d1.mjs';
import {namedGovernanceScope} from './institutional-mfa-d1.mjs';
const REJECTED=new Set(['provider_rejected','provider_credential_rejected','provider_rate_limited','idempotency_conflict']);
const UNAVAILABLE=new Set(['provider_unreachable','provider_unavailable','provider_paused']);
export function outcomeOf(mailer,result){
  if(mailer?.mode==='disabled')return 'not_configured';
  if(result?.delivered===true)return mailer?.mode==='provider'?'provider_accepted':'synthetic_accepted';
  const r=result?.reason;
  if(r==='recipient_not_allowed'||(mailer?.mode==='provider'&&r===undefined))return 'blocked_recipient';   // restricted-environment mailers refuse unapproved recipients
  if(REJECTED.has(r))return 'provider_rejected';
  if(UNAVAILABLE.has(r))return 'provider_unavailable';
  if(r==='invalid_message')return 'invalid_message';
  return 'send_failed';
}
// Best effort: a diagnostics problem must never change the outcome of the action it describes.
export async function recordOutcome(db,userId,purpose,outcome){
  try{await db.prepare('INSERT INTO email_delivery_outcomes(user_id,purpose,outcome,created_at) SELECT ?,?,?,unixepoch() WHERE '+GUARD+' AND EXISTS(SELECT 1 FROM users WHERE id=?)').bind(userId,purpose,outcome,userId).run();}catch{/* never affects the caller */}
}
const STATE={provider_accepted:'sent',synthetic_accepted:'sent',blocked_recipient:'blocked_recipient',provider_rejected:'provider_rejected',provider_unavailable:'provider_unavailable',send_failed:'provider_unavailable',invalid_message:'provider_rejected',withheld_limit:'withheld_limit',not_configured:'not_configured'};
export const stateOf=outcome=>STATE[outcome]??null;
// Latest outcome for one account and purpose, as a state code the client turns into plain words. 'pending' = a challenge exists and the (deferred) send has not finished.
export async function latestDelivery(db,userId,purpose='verify_email'){
  const r=await db.prepare("SELECT o.outcome,o.created_at,(SELECT MAX(created_at) FROM account_challenges c WHERE c.user_id=o.user_id AND c.purpose=?) challenged FROM email_delivery_outcomes o WHERE o.user_id=? AND o.purpose=? ORDER BY o.id DESC LIMIT 1").bind(purpose,userId,purpose).first();
  const open=await db.prepare("SELECT created_at FROM account_challenges WHERE user_id=? AND purpose=? AND consumed_at IS NULL AND expires_at>unixepoch() ORDER BY created_at DESC LIMIT 1").bind(userId,purpose).first();
  if(r&&(!open||r.created_at>=open.created_at))return {state:STATE[r.outcome],at:r.created_at};
  return open?{state:'pending',at:open.created_at}:(r?{state:STATE[r.outcome],at:r.created_at}:null);
}
// Operator aggregate: counts per purpose and outcome for the last 7 days. No account, address or token.
export async function deliverySummary(db,key,token){
  const s=await namedGovernanceScope(db,key,token,'audit.read');
  const r=await atomic(db,[db.prepare('SELECT 1 ok WHERE '+s.sql).bind(...s.args),
    db.prepare('SELECT purpose,outcome,COUNT(*) n,MAX(created_at) last_at FROM email_delivery_outcomes WHERE created_at>unixepoch()-604800 AND '+s.sql+' GROUP BY purpose,outcome ORDER BY purpose,outcome').bind(...s.args)]);
  if(r[0].results.length!==1)throw Error('platform_authentication_required');
  return {window_days:7,outcomes:r[1].results};
}
