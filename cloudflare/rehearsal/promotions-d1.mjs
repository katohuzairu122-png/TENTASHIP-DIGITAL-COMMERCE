// TCDC-PROMO-P2: administrator promotions for the public discovery page (migration 0048).
// Authority: a named-MFA institutional operator only (scope 'pcom.write'; auditors, responders and reviewers are refused). The scope is
// checked first, so a caller without authority learns nothing about the body shape, and again inside every D1 batch.
// Content is a title, short text, one internal-page button and media already stored by the upload block (P3); no external URL is possible.
// Edits are draft-only: a live promotion is withdrawn (back to draft), changed, then published again, so public content never changes in place.
// Every change is revision-checked and writes an attributed promotion event and a platform audit row in the same atomic batch.
import {atomic,randomId,requireId} from './commercial-d1.mjs';
import {need} from './onboarding-d1.mjs';
import {namedGovernanceScope} from './institutional-mfa-d1.mjs';

const text=(x,min,max)=>{need(typeof x==='string'&&!/[\x00-\x1f\x7f\ud800-\udfff]/u.test(x),'invalid_promotion');const v=x.trim(),n=[...v].length;need(n>=min&&n<=max,'invalid_promotion');return v;};
const reasonOf=x=>{need(typeof x==='string'&&!/[\x00-\x1f\x7f\ud800-\udfff]/u.test(x),'invalid_promotion');const v=x.trim();need(v&&[...v].length<=120,'invalid_promotion');return v;};
// Fixed internal destinations only. A storefront is addressed by its opaque business id or its reserved alias; nothing else, no query string.
const FIXED=new Set(['/discover','/help','/track-order','/track-request','/merchant/personal']);
export function internalTarget(x){
  need(typeof x==='string'&&x.length<=200,'invalid_promotion');
  need(FIXED.has(x)||/^\/shop\/[a-f0-9]{32}$/.test(x)||/^\/s\/[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(x),'invalid_promotion');
  return x;
}
const mediaId=x=>{need(typeof x==='string'&&/^[a-f0-9]{32}$/.test(x),'invalid_promotion');return x;};
function fields(d){
  need(d&&typeof d==='object'&&!Array.isArray(d),'invalid_promotion');
  const poster=d.poster_id===undefined||d.poster_id===null?null:mediaId(d.poster_id);
  need(Number.isSafeInteger(d.position)&&d.position>=1&&d.position<=99,'invalid_promotion');
  return {title:text(d.title,1,80),body:text(d.body,0,240),button_label:text(d.button_label,1,30),target_path:internalTarget(d.target_path),media_id:mediaId(d.media_id),poster_id:poster,position:d.position,reason:reasonOf(d.reason)};
}
const revisionOf=d=>{need(Number.isSafeInteger(d?.expected_revision)&&d.expected_revision>=1,'invalid_promotion');return d.expected_revision;};
const MEDIA_COLUMNS="m.kind mk,m.content_type mt,m.size_bytes ms,m.width mw,m.height mh,m.duration_ms md,m.alt_text ma";
const BASE="SELECT p.*,"+MEDIA_COLUMNS+",(SELECT kind FROM promotion_media q WHERE q.id=p.poster_id) pk FROM promotions p JOIN promotion_media m ON m.id=p.media_id";
// r2_key and the digest are storage internals and are never returned.
const shape=r=>({id:r.id,title:r.title,body:r.body,button_label:r.button_label,target_path:r.target_path,position:r.position,state:r.state,revision:r.revision,
  media:{id:r.media_id,kind:r.mk,content_type:r.mt,size_bytes:r.ms,width:r.mw,height:r.mh,duration_ms:r.md,alt_text:r.ma},poster_id:r.poster_id??null,
  created_at:r.created_at,updated_at:r.updated_at,published_at:r.published_at??null});
// Database rules (live limit, poster pairing, media cap) surface as stable domain errors instead of storage failures.
async function run(db,statements){
  try{return await atomic(db,statements);}catch(e){
    const m=String(e?.message??'');
    if(m.includes('promotion live limit'))throw new Error('promotion_live_limit');
    if(m.includes('poster')||m.includes('promotion media limit'))throw new Error('invalid_promotion');
    throw e;
  }
}
const mediaPresent=(media,poster)=>"EXISTS(SELECT 1 FROM promotion_media WHERE id="+media+")"+(poster?" AND EXISTS(SELECT 1 FROM promotion_media WHERE id="+poster+")":"");
const AUDIT=[
  // Both rows are written only when the guarded change above really happened (revision matches, written once).
  "INSERT INTO promotion_events SELECT ?,p.id,?,p.revision,?,unixepoch() FROM promotions p WHERE p.id=? AND p.revision=? AND NOT EXISTS(SELECT 1 FROM promotion_events e WHERE e.promotion_id=p.id AND e.revision=p.revision)",
  "INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,?,?,?,unixepoch() WHERE changes()=1"
];

export async function listPromotions(db,key,token){
  const s=await namedGovernanceScope(db,key,token,'pcom.write');
  const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare(BASE+" WHERE "+s.sql+" ORDER BY CASE p.state WHEN 'published' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END,p.position,p.created_at,p.id LIMIT 200").bind(...s.args)]);
  need(r[0].results.length===1,'platform_authentication_required');
  const items=r[1].results.map(shape);
  return {promotions:items,live:items.filter(x=>x.state==='published').length,live_limit:5};
}
export async function readPromotion(db,key,token,id){
  requireId(id);const s=await namedGovernanceScope(db,key,token,'pcom.write');
  const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),db.prepare(BASE+" WHERE p.id=? AND "+s.sql).bind(id,...s.args),
    db.prepare("SELECT action,revision,actor_account_id,created_at FROM promotion_events WHERE promotion_id=? AND "+s.sql+" ORDER BY created_at,revision LIMIT 200").bind(id,...s.args)]);
  need(r[0].results.length===1,'platform_authentication_required');need(r[1].results.length===1,'not_found');
  return {...shape(r[1].results[0]),events:r[2].results};
}
export async function createPromotion(db,key,token,d){
  const s=await namedGovernanceScope(db,key,token,'pcom.write');
  const v=fields(d),id=randomId();
  const r=await run(db,[
    db.prepare("INSERT INTO promotions SELECT ?,?,?,?,?,?,?,?,'draft',1,?,unixepoch(),unixepoch(),NULL WHERE "+s.sql+" AND "+mediaPresent('?',v.poster_id&&'?')+" RETURNING id")
      .bind(id,v.title,v.body,v.button_label,v.target_path,v.media_id,v.poster_id,v.position,s.a.id,...s.args,v.media_id,...(v.poster_id?[v.poster_id]:[])),
    db.prepare(AUDIT[0]).bind(randomId(),'create',s.a.id,id,1),
    db.prepare(AUDIT[1]).bind(s.actor,'promotion.create',id,v.reason)
  ]);
  need(r[0].results.length===1,'promotion_unavailable_or_stale');
  return readPromotion(db,key,token,id);
}
export async function editPromotion(db,key,token,id,d){
  requireId(id);const s=await namedGovernanceScope(db,key,token,'pcom.write');
  const v=fields(d),rev=revisionOf(d);
  const r=await run(db,[
    db.prepare("UPDATE promotions SET title=?,body=?,button_label=?,target_path=?,media_id=?,poster_id=?,position=?,revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND state='draft' AND "+s.sql+" AND "+mediaPresent('?',v.poster_id&&'?')+" RETURNING id")
      .bind(v.title,v.body,v.button_label,v.target_path,v.media_id,v.poster_id,v.position,id,rev,...s.args,v.media_id,...(v.poster_id?[v.poster_id]:[])),
    db.prepare(AUDIT[0]).bind(randomId(),'edit',s.a.id,id,rev+1),
    db.prepare(AUDIT[1]).bind(s.actor,'promotion.edit',id,v.reason)
  ]);
  need(r[0].results.length===1,'promotion_unavailable_or_stale');
  return readPromotion(db,key,token,id);
}
// publish: draft -> published, withdraw: published -> draft, archive: draft or published -> archived (final).
const TRANSITIONS={
  publish:{from:["'draft'"],to:'published',set:'state=\'published\',published_at=unixepoch()',action:'publish'},
  withdraw:{from:["'published'"],to:'draft',set:'state=\'draft\',published_at=NULL',action:'withdraw'},
  archive:{from:["'draft'","'published'"],to:'archived',set:'state=\'archived\'',action:'archive'}
};
export async function transitionPromotion(db,key,token,id,kind,d){
  requireId(id);const t=TRANSITIONS[kind];need(t,'invalid_promotion');
  const s=await namedGovernanceScope(db,key,token,'pcom.write');
  const rev=revisionOf(d),reason=reasonOf(d.reason);
  const r=await run(db,[
    db.prepare("UPDATE promotions SET "+t.set+",revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND state IN ("+t.from.join(',')+") AND "+s.sql+" RETURNING id").bind(id,rev,...s.args),
    db.prepare(AUDIT[0]).bind(randomId(),t.action,s.a.id,id,rev+1),
    db.prepare(AUDIT[1]).bind(s.actor,'promotion.'+t.action,id,reason)
  ]);
  need(r[0].results.length===1,'promotion_unavailable_or_stale');
  return readPromotion(db,key,token,id);
}

// P4: public, bounded read model. Never returns drafts, archived items, private metadata or audit history.
export async function publicPromotions(db){
  const {results}=await db.prepare("SELECT p.id,p.title,p.body,p.button_label,p.target_path,p.media_id,p.poster_id,m.kind,m.alt_text,m.width,m.height FROM promotions p JOIN promotion_media m ON m.id=p.media_id WHERE p.state='published' ORDER BY p.position,p.created_at,p.id LIMIT 5").all();
  return {promotions:results.map(r=>({
    id:r.id,title:r.title,body:r.body,button_label:r.button_label,target_path:internalTarget(r.target_path),
    kind:r.kind,media_url:'/promo-media/'+mediaId(r.media_id),poster_url:r.poster_id?'/promo-media/'+mediaId(r.poster_id):null,
    alt_text:r.alt_text,width:r.width,height:r.height
  }))};
}
