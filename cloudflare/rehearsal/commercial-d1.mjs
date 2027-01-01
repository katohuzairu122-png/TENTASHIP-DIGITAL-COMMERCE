// CF-06B: isolated repository port over the ORIGINAL commerce schema.
// No HTTP entrypoint; no generic SQL transport, fallback or production activation.
const ID=/^[a-f0-9]{32}$/;
const TOKEN=/^[A-Za-z0-9_-]{43}$/;
const GUARD="EXISTS (SELECT 1 FROM system_metadata WHERE key='product' AND value='TCDC') AND NOT EXISTS (SELECT 1 FROM system_metadata WHERE key='restore_quarantine')";
const AUTH="SELECT m.user_id FROM memberships m JOIN sessions s ON s.user_id=m.user_id WHERE m.business_id=? AND s.token_hash=? AND s.expires_at>unixepoch() AND m.role IN ('owner','manager') AND "+GUARD;
function requireId(value) {
  if(typeof value!=='string'||!ID.test(value)) throw new Error('invalid_reference');
}
async function hashToken(token) {
  if(typeof token!=='string'||!TOKEN.test(token)) throw new Error('authentication_required');
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),n=>n.toString(16).padStart(2,'0')).join('');
}
function randomId(){return crypto.randomUUID().replaceAll('-','');}
async function atomic(db,statements) {
  let results;
  try{results=await db.batch(statements);}catch(e){if(/open_order_limit/.test(String(e?.message)+String(e?.cause?.message??'')))throw new Error('open_order_limit');throw e;}
  if(results.length!==statements.length||results.some(r=>r.success!==true)) throw new Error('storage_unavailable');
  return results;
}
// Every row query independently checks the live session and membership inside
// the same D1 batch. No user ID or role supplied by the caller is trusted.
const VIEWS=Object.freeze({
  business:"SELECT id,name,created_at FROM businesses WHERE id=?",
  branches:"SELECT id,name,timezone FROM branches WHERE business_id=? ORDER BY id LIMIT 100",
  catalogues:"SELECT id,name,industry,revision,status,public_version FROM catalogues WHERE business_id=? ORDER BY id LIMIT 100",
  products:"SELECT id,catalogue_id,kind,name,category_id FROM catalogue_entries WHERE business_id=? ORDER BY id LIMIT 100",
  stock:"SELECT branch_id,item_id,on_hand,threshold,revision FROM inventory_stock WHERE business_id=? ORDER BY branch_id,item_id LIMIT 100",
  orders:"SELECT id,catalogue_id,branch_id,state,revision,created_at,updated_at FROM commerce_orders WHERE business_id=? ORDER BY created_at DESC,id DESC LIMIT 100",
  requests:"SELECT id,catalogue_id,branch_id,kind,state,revision,starts_at,ends_at,created_at FROM commercial_requests WHERE business_id=? ORDER BY created_at DESC,id DESC LIMIT 100",
  receipts:"SELECT id,order_id,event_kind,amount_minor,currency,created_at FROM order_finance_events WHERE business_id=? ORDER BY created_at DESC,id DESC LIMIT 100",
  licence:"SELECT plan_id,plan_version,status,starts_at,expires_at,revision FROM commercial_licences WHERE business_id=?"
});
export async function merchantWorkspace(db,token,business) {
  requireId(business);
  const hash=await hashToken(token);
  const entries=Object.entries(VIEWS);
  const statements=[db.prepare(AUTH).bind(business,hash),
    ...entries.map(([,query])=>db.prepare('SELECT * FROM ('+query+') WHERE EXISTS ('+AUTH+')').bind(business,business,hash))];
  const results=await atomic(db,statements);
  if(results[0].results.length!==1) throw new Error('not_found');
  return Object.fromEntries(entries.map(([name],i)=>[name,results[i+1].results]));
}
export async function revokeMerchantSession(db,token) {
  const hash=await hashToken(token);
  await atomic(db,[db.prepare('DELETE FROM sessions WHERE token_hash=? AND '+GUARD).bind(hash),db.prepare('DELETE FROM merchant_mfa_enrol_sessions WHERE token_hash=? AND '+GUARD).bind(hash)]);
  return {status:'revoked'};
}
// One real domain mutation: Catalogue.withdraw. An audit row is inserted only
// if all predicates hold. The guarded update uses that exact audit row as its
// authorization witness; both changes commit together or both roll back.
// An explicit revision prevents conflicting stale commands.
export async function withdrawCatalogue(db,token,business,catalogue,revision,{archive=false}={}) {
  requireId(business);requireId(catalogue);
  if(!Number.isSafeInteger(revision)||revision<1||typeof archive!=='boolean')throw new Error('invalid_revision');
  const hash=await hashToken(token), audit=randomId(), state=archive?'archived':'draft';
  const result=await atomic(db,[
    db.prepare("INSERT INTO identity_audit(id,business_id,actor_id,action,target_id,created_at) SELECT ?,c.business_id,a.user_id,?,c.id,unixepoch() FROM catalogues c JOIN ("+AUTH+") a WHERE c.business_id=? AND c.id=? AND c.revision=? AND c.status<>'archived'").bind(audit,archive?'catalogue.archive':'catalogue.unpublish',business,hash,business,catalogue,revision),
    db.prepare("UPDATE catalogues SET status=?,public_version=NULL,revision=revision+1 WHERE business_id=? AND id=? AND revision=? AND EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)").bind(state,business,catalogue,revision,audit,business,catalogue),
    db.prepare("SELECT c.id,c.status,c.revision,c.public_version FROM catalogues c JOIN identity_audit a ON a.business_id=c.business_id AND a.target_id=c.id WHERE a.id=? AND c.business_id=? AND c.id=?").bind(audit,business,catalogue)
  ]);
  if(result[2].results.length!==1)throw new Error('not_found_or_stale_revision');
  return result[2].results[0];
}

export {GUARD,AUTH,atomic,hashToken,randomId,requireId};
