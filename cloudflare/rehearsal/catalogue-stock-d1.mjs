// Original schema, local-only commands; no public route.
import {AUTH,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
export const LICENCE="EXISTS(SELECT 1 FROM licence_policy p WHERE p.id=1 AND (EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id=c.business_id AND l.status='active' AND l.starts_at<=unixepoch() AND l.expires_at>unixepoch()) OR (p.strict=0 AND NOT EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id=c.business_id))))";
// UAT-02: an enrolled business must hold publication eligibility; a business approved through the review flow additionally needs its
// durable first-menu marker. Legacy local grants (no approval row) keep the original semantics.
export const APPROVED="EXISTS(SELECT 1 FROM publication_approvals a WHERE a.business_id=p.business_id AND a.business_approved=1 AND a.approved_activity=p.activity AND a.menu_approved>=a.menu_gate)";
// Default-deny: a commercial-profile business is public only with publication enabled AND a completed approval for its current category.
const PUBLICATION="NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=c.business_id AND (p.publication=0 OR NOT "+APPROVED+"))";
export const ACTIVE_ENTRY="NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id)";
export const SNAPSHOT=[
"json_patch(json_object('id',c.id,'name',c.name,'industry',c.industry,",
"'groups',json((SELECT json_group_array(json_object('id',g.id,'kind',g.kind,'name',g.name)) FROM (SELECT id,kind,name FROM catalogue_groups WHERE business_id=c.business_id AND catalogue_id=c.id ORDER BY name,id) g)),",
"'entries',json((SELECT json_group_array(json(CASE WHEN d.details IS NULL THEN json_object('id',e.id,'kind',e.kind,'name',e.name,'category_id',e.category_id) ELSE json_object('id',e.id,'kind',e.kind,'name',e.name,'category_id',e.category_id,'details',json(d.details)) END)) FROM (SELECT id,kind,name,category_id FROM catalogue_entries WHERE business_id=c.business_id AND catalogue_id=c.id AND NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=catalogue_entries.business_id AND x.catalogue_id=catalogue_entries.catalogue_id AND x.entry_id=catalogue_entries.id) ORDER BY name,id) e LEFT JOIN product_details d ON d.business_id=c.business_id AND d.catalogue_id=c.id AND d.entry_id=e.id)),",
"'collection_entries',json((SELECT json_group_array(json_object('collection_id',l.collection_id,'entry_id',l.entry_id)) FROM (SELECT collection_id,entry_id FROM catalogue_collection_entries WHERE business_id=c.business_id AND catalogue_id=c.id AND NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=catalogue_collection_entries.business_id AND x.catalogue_id=catalogue_collection_entries.catalogue_id AND x.entry_id=catalogue_collection_entries.entry_id) ORDER BY collection_id,entry_id) l)),",
"'enabled_modes',json_array('display')),COALESCE((SELECT json_object('storefront',json(design)) FROM storefront_designs WHERE business_id=c.business_id AND catalogue_id=c.id),'{}'))"
].join('');
export async function publishDraft(db,token,business,catalogue,expected){
  requireId(business);requireId(catalogue);
  if(!Number.isSafeInteger(expected)||expected<1)throw Error('invalid_revision');
  const hash=await hashToken(token),audit=randomId();
  if(await db.prepare("SELECT 1 FROM pcom_profiles p WHERE p.business_id=? AND p.publication=1 AND NOT "+APPROVED).bind(business).first())throw Error('publication_approval_required');
  const results=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,a.user_id,'catalogue.publish',c.id,unixepoch() FROM catalogues c JOIN ("+AUTH+") a WHERE c.business_id=? AND c.id=? AND c.revision=? AND c.status IN ('draft','published') AND "+LICENCE+" AND "+PUBLICATION+" AND EXISTS(SELECT 1 FROM catalogue_entries e WHERE e.business_id=c.business_id AND e.catalogue_id=c.id AND "+ACTIVE_ENTRY+") AND (SELECT COUNT(*) FROM catalogue_versions v WHERE v.business_id=c.business_id AND v.catalogue_id=c.id)<500").bind(audit,business,hash,business,catalogue,expected),
    db.prepare("INSERT INTO catalogue_versions SELECT c.business_id,c.id,(SELECT COALESCE(MAX(version),0)+1 FROM catalogue_versions v WHERE v.business_id=c.business_id AND v.catalogue_id=c.id),"+SNAPSHOT+",unixepoch(),a.actor_id FROM catalogues c JOIN identity_audit a ON a.business_id=c.business_id AND a.target_id=c.id WHERE a.id=? AND c.business_id=? AND c.id=?").bind(audit,business,catalogue),
    db.prepare("UPDATE catalogues SET status='published',public_version=(SELECT MAX(version) FROM catalogue_versions WHERE business_id=? AND catalogue_id=?),revision=revision+1 WHERE business_id=? AND id=? AND revision=? AND EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)").bind(business,catalogue,business,catalogue,expected,audit,business,catalogue),
    db.prepare("SELECT c.id,c.status,c.revision,c.public_version FROM catalogues c JOIN identity_audit a ON a.business_id=c.business_id AND a.target_id=c.id WHERE a.id=? AND c.business_id=? AND c.id=?").bind(audit,business,catalogue)
  ]);
  if(results[3].results.length!==1)throw Error('publication_unavailable');
  return results[3].results[0];
}
const NO_EXPIRED="NOT EXISTS(SELECT 1 FROM inventory_reservations r WHERE r.business_id=s.business_id AND r.branch_id=s.branch_id AND r.item_id=s.item_id AND r.state='held' AND r.expires_at<=unixepoch())";
const HELD="(SELECT COALESCE(SUM(quantity),0) FROM inventory_reservations r WHERE r.business_id=s.business_id AND r.branch_id=s.branch_id AND r.item_id=s.item_id AND r.state='held' AND r.expires_at>unixepoch())";
export async function reserveStock(db,token,business,branch,item,key,quantity,ttl=900){
  for(const x of [business,branch,item])requireId(x);
  if(typeof key!=='string'||!key.trim()||[...key].length>100||/[\x00-\x1f\ud800-\udfff]/u.test(key)||!Number.isInteger(quantity)||quantity<1||quantity>1e6||!Number.isInteger(ttl)||ttl<1||ttl>3600)throw Error('invalid_reservation');
  key=key.trim();
  const hash=await hashToken(token),rid=randomId();
  const results=await atomic(db,[
    db.prepare("INSERT INTO inventory_reservations SELECT ?,s.business_id,s.branch_id,s.item_id,?,?,'held',unixepoch(),unixepoch()+? FROM inventory_stock s JOIN inventory_items i ON i.business_id=s.business_id AND i.id=s.item_id JOIN catalogues c ON c.business_id=i.business_id AND c.id=i.catalogue_id WHERE s.business_id=? AND s.branch_id=? AND s.item_id=? AND c.status<>'archived' AND s.schedule='null' AND "+NO_EXPIRED+" AND s.on_hand-"+HELD+">=? AND EXISTS("+AUTH+") ON CONFLICT(business_id,branch_id,item_id,request_key) DO NOTHING").bind(rid,key,quantity,ttl,business,branch,item,quantity,business,hash),
    db.prepare("UPDATE inventory_stock SET revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=? AND EXISTS(SELECT 1 FROM inventory_reservations WHERE id=? AND business_id=? AND branch_id=? AND item_id=?)").bind(business,branch,item,rid,business,branch,item),
    db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) SELECT s.business_id,s.branch_id,s.item_id,a.user_id,'reserve',0,s.on_hand,r.id,'internal hold',r.created_at FROM inventory_stock s JOIN inventory_reservations r ON r.business_id=s.business_id AND r.branch_id=s.branch_id AND r.item_id=s.item_id JOIN sessions a ON a.token_hash=? WHERE r.id=? AND s.business_id=? AND s.branch_id=? AND s.item_id=?").bind(hash,rid,business,branch,item),
    db.prepare("SELECT r.* FROM inventory_reservations r WHERE r.business_id=? AND r.branch_id=? AND r.item_id=? AND r.request_key=? AND EXISTS("+AUTH+")").bind(business,branch,item,key,business,hash)
  ]);
  const row=results[3].results[0];
  if(!row)throw Error('reservation_unavailable');
  if(row.quantity!==quantity||row.expires_at-row.created_at!==ttl)throw Error('idempotency_conflict');
  return row;
}
