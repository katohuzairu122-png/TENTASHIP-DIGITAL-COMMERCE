// Bounded authoring port. Existing original schema and revision/audit witnesses.
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
// UAT-04Q: proposed per-product photo limit (Owner decision pending; configurable here, never above the 8-reference storage ceiling).
export const PRODUCT_PHOTO_LIMIT=5;
import {need,label} from './onboarding-d1.mjs';
import {sanitizeUploadImage} from './image-formats.mjs';
const catalogueFields='c.id,c.name,c.industry,c.revision,c.status,c.public_version';
const industries=['general','restaurant','fashion','jewellery','retail','wholesale','services','hospitality'];
import {LISTING_LIMIT} from './free-gates-d1.mjs';
import {entryRoom,mediaRoom,businessMediaRoom,assertNotRestricted,refuse,assertDatabaseRoom,BIZ_MEDIA_USED} from './capacity-d1.mjs';
import {mediaStoreOf,r2ObjectKey,putCanonical} from './r2-media-d1.mjs';
const licence="EXISTS(SELECT 1 FROM licence_policy p WHERE p.id=1 AND (EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id=c.business_id AND l.status='active' AND l.starts_at<=unixepoch() AND l.expires_at>unixepoch()) OR (p.strict=0 AND NOT EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id=c.business_id))))";
const editable="c.status<>'archived' AND "+licence;
const witness="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=?)";
const currencies={USD:2,EUR:2,GBP:2,KWD:3,UGX:0,AED:2,SAR:2,QAR:2,JPY:0,INR:2,BDT:2,KES:2};
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
function rev(x){need(integer(x,1,1e9),'invalid_revision');}
async function readCatalogue(db,token,b,k=null){
 requireId(b);if(k)requireId(k);const h=await hashToken(token);
 const scope="c.business_id=? "+(k?"AND c.id=? ":"")+"AND EXISTS("+AUTH+")",args=[b,...(k?[k]:[]),b,h];
 const statements=[db.prepare(AUTH).bind(b,h),db.prepare("SELECT "+catalogueFields+" FROM catalogues c WHERE "+scope+" ORDER BY c.id LIMIT 100").bind(...args)];
 if(k)for(const query of [
  "SELECT g.id,g.kind,g.name FROM catalogue_groups g JOIN catalogues c ON c.business_id=g.business_id AND c.id=g.catalogue_id",
  "SELECT e.id,e.kind,e.name,e.category_id,COALESCE(x.state,'active') state,d.details FROM catalogue_entries e JOIN catalogues c ON c.business_id=e.business_id AND c.id=e.catalogue_id LEFT JOIN entry_lifecycle x ON x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id LEFT JOIN product_details d ON d.business_id=e.business_id AND d.catalogue_id=e.catalogue_id AND d.entry_id=e.id",
  "SELECT l.collection_id,l.entry_id FROM catalogue_collection_entries l JOIN catalogues c ON c.business_id=l.business_id AND c.id=l.catalogue_id",
  "SELECT d.design FROM storefront_designs d JOIN catalogues c ON c.business_id=d.business_id AND c.id=d.catalogue_id"
 ])statements.push(db.prepare(query+" WHERE "+scope).bind(...args));
 const r=await atomic(db,statements);need(r[0].results.length===1);if(!k)return {items:r[1].results};const c=r[1].results[0];need(c);
 return {...c,draft:{id:c.id,name:c.name,industry:c.industry,groups:r[2].results,entries:r[3].results.map(({details,...e})=>({...e,...(details?{details:JSON.parse(details)}:{})})),collection_entries:r[4].results,enabled_modes:['display'],...(r[5].results[0]?{storefront:JSON.parse(r[5].results[0].design)}:{})}};
}
export {readCatalogue};
export async function createCatalogue(db,token,b,d){
 requireId(b);const h=await hashToken(token),id=randomId(),a=randomId(),name=label(d.name),industry=d.industry??'general';need(industries.includes(industry),'invalid_industry');
 const r=await atomic(db,[
  db.prepare("INSERT INTO catalogues(id,business_id,name,industry) SELECT ?,c.business_id,?,? FROM (SELECT id business_id FROM businesses WHERE id=?) c WHERE EXISTS("+AUTH+") AND "+licence+" AND (SELECT COUNT(*) FROM catalogues WHERE business_id=c.business_id)<COALESCE((SELECT CASE plan_id WHEN 'starter' THEN 2 WHEN 'growth' THEN 10 WHEN 'white_label' THEN 25 WHEN 'enterprise' THEN 100 ELSE 0 END FROM commercial_licences WHERE business_id=c.business_id),100)").bind(id,name,industry,b,b,h),
  db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,a.user_id,'catalogue.create',c.id,unixepoch() FROM catalogues c JOIN ("+AUTH+") a WHERE c.business_id=? AND c.id=?").bind(a,b,h,b,id),
  db.prepare("SELECT "+catalogueFields+" FROM catalogues c WHERE c.business_id=? AND c.id=? AND "+witness).bind(b,id,a,b)
 ]);need(r[2].results.length===1,'catalogue_unavailable');return r[2].results[0];
}
export async function updateCatalogue(db,token,b,k,d){
 requireId(b);requireId(k);rev(d.expected_revision);const h=await hashToken(token),a=randomId(),name=d.name===undefined?null:label(d.name),industry=d.industry??null;
 need(industry===null||industries.includes(industry),'invalid_industry');
 const r=await atomic(db,[
  db.prepare("UPDATE catalogues AS c SET name=COALESCE(?,name),industry=COALESCE(?,industry),revision=revision+1 WHERE c.business_id=? AND c.id=? AND c.revision=? AND "+editable+" AND EXISTS("+AUTH+") RETURNING id,name,industry,revision,status,public_version").bind(name,industry,b,k,d.expected_revision,b,h),
  db.prepare("INSERT INTO identity_audit SELECT ?,?,a.user_id,'catalogue.update',?,unixepoch() FROM ("+AUTH+") a WHERE changes()=1").bind(a,b,k,b,h)
 ]);need(r[0].results.length===1,'catalogue_unavailable');return r[0].results[0];
}
// Business Link presentation uses the original storefront_designs JSON and catalogue revision.
// Only existing media referenced by this catalogue's active draft entries may be selected;
// public rendering independently resolves against the immutable published snapshot.
export function normalizeBusinessLink(input,entries,brandUrls=[]){
 need(input&&typeof input==='object'&&!Array.isArray(input)&&['cover,gallery,logo,updates','cover,gallery,logo,table_ordering,updates'].includes(Object.keys(input).sort().join(',')),'invalid_design');
 need(input.table_ordering===undefined||typeof input.table_ordering==='boolean','invalid_design'); // Owner opt-in to table-code ordering; travels in the published snapshot, off unless true
 const images=new Set(entries.filter(e=>!e.state||e.state==='active').flatMap(e=>(e.details?.media??[]).filter(m=>m.kind==='image').map(m=>m.url)).concat(brandUrls).filter(u=>/^\/media\/[a-f0-9]{32}$/.test(u)));
 const image=v=>{need(v===null||typeof v==='string'&&images.has(v),'invalid_local_image_reference');return v;};
 need(Array.isArray(input.gallery)&&input.gallery.length<=12&&new Set(input.gallery).size===input.gallery.length,'invalid_design');
 need(Array.isArray(input.updates)&&input.updates.length<=5,'invalid_design');
 const updates=input.updates.map(v=>{need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')==='body,title','invalid_design');return {title:label(v.title,80),body:label(v.body,300)};});
 return {logo:image(input.logo),cover:image(input.cover),gallery:input.gallery.map(image).map(v=>{need(v!==null,'invalid_design');return v;}),updates,...(input.table_ordering===true?{table_ordering:true}:{})};
}
export async function updateBusinessLinkDesign(db,token,b,k,d){
 requireId(b);requireId(k);rev(d.expected_revision);
 const h=await hashToken(token),owner=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'");
 need(await db.prepare(owner).bind(b,h).first(),'not_found');
 const current=await readCatalogue(db,token,b,k);need(current.revision===d.expected_revision,'catalogue_unavailable');
 const brand=(await db.prepare("SELECT id FROM product_media_objects WHERE business_id=? AND catalogue_id=? AND entry_id IN ('brand-logo','brand-cover')").bind(b,k).all()).results.map(x=>'/media/'+x.id);
 const design={...(current.draft.storefront??{}),business_link:normalizeBusinessLink(d.business_link,current.draft.entries,brand)};
 const doc=JSON.stringify(design);need(doc.length<=14000,'invalid_design');await assertDatabaseRoom(db);
 const a=randomId(),r=await atomic(db,[
  db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,u.user_id,'storefront.business_link.draft',c.id,unixepoch() FROM catalogues c JOIN ("+owner+") u WHERE c.business_id=? AND c.id=? AND c.revision=? AND "+editable).bind(a,b,h,b,k,d.expected_revision),
  db.prepare("INSERT INTO storefront_designs(business_id,catalogue_id,design) SELECT ?,?,? WHERE "+witness+" ON CONFLICT(business_id,catalogue_id) DO UPDATE SET design=excluded.design").bind(b,k,doc,a,b),
  db.prepare("UPDATE catalogues SET revision=revision+1 WHERE business_id=? AND id=? AND revision=? AND "+witness).bind(b,k,d.expected_revision,a,b)
 ]);
 need(r[0].meta.changes===1&&r[2].meta.changes===1,'catalogue_unavailable');
 return readCatalogue(db,token,b,k);
}
async function refuseIfRestricted(db,resource,incoming=0){try{await assertNotRestricted(db,resource,incoming);}catch(e){if(e.message==='capacity_restricted')await refuse(db,resource);throw e;}}
export async function createEntry(db,token,b,k,d){
 requireId(b);requireId(k);const id=randomId(),a=randomId(),h=await hashToken(token),name=label(d.name),kind=d.kind,cat=d.category_id??null;need(['product','service'].includes(kind),'invalid_entry_kind');if(cat)requireId(cat);
 const room=entryRoom(db);
 const r=await atomic(db,[
  db.prepare("INSERT INTO catalogue_entries SELECT ?,c.business_id,c.id,?,?,? FROM catalogues c WHERE c.business_id=? AND c.id=? AND "+editable+" AND EXISTS("+AUTH+") AND (? IS NULL OR EXISTS(SELECT 1 FROM catalogue_groups g WHERE g.business_id=c.business_id AND g.catalogue_id=c.id AND g.id=? AND g.kind='category')) AND (SELECT COUNT(*) FROM catalogue_entries WHERE business_id=c.business_id AND catalogue_id=c.id)<200 AND (SELECT COUNT(*) FROM catalogue_entries WHERE business_id=c.business_id)<"+LISTING_LIMIT("c.business_id")+" AND "+room.sql).bind(id,kind,name,cat,b,k,b,h,cat,cat,...room.args),
  db.prepare("INSERT INTO identity_audit SELECT ?,e.business_id,a.user_id,'catalogue.entry.create',e.id,unixepoch() FROM catalogue_entries e JOIN ("+AUTH+") a WHERE e.business_id=? AND e.id=?").bind(a,b,h,b,id),
  db.prepare("UPDATE catalogues SET revision=revision+1 WHERE business_id=? AND id=? AND "+witness).bind(b,k,a,b),
  db.prepare("SELECT id,kind,name,category_id FROM catalogue_entries WHERE business_id=? AND id=? AND "+witness).bind(b,id,a,b)
 ]);if(r[3].results.length!==1)await refuseIfRestricted(db,'entries');need(r[3].results.length===1,'catalogue_unavailable');return r[3].results[0];
}
function normalizeBase(d){
 need(d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).every(k=>['description','sku','specifications','attributes','variants','media','price','production'].includes(k)),'invalid_product_details');
 // Made-to-order allocation is a separate, still unsupported port.
 need(d.production==null,'unsupported_product_details');
 const media=d.media??[];need(Array.isArray(media)&&media.length<=8,'invalid_product_details');
 const mediaIds=new Set();const normalizedMedia=media.map(m=>{need(m&&['alt,kind,url','alt,kind,thumb,url'].includes(Object.keys(m).sort().join(','))&&m.kind==='image'&&typeof m.url==='string'&&/^\/media\/[a-f0-9]{32}$/.test(m.url)&&!mediaIds.has(m.url)&&(m.thumb===undefined||(typeof m.thumb==='string'&&/^\/media\/[a-f0-9]{32}$/.test(m.thumb)&&m.thumb!==m.url&&!mediaIds.has(m.thumb))),'invalid_local_image_reference');mediaIds.add(m.url);if(m.thumb)mediaIds.add(m.thumb);return {kind:'image',url:m.url,alt:label(m.alt,200),...(m.thumb?{thumb:m.thumb}:{})};});
 function pairs(x){need(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length<=20,'invalid_product_details');const out=Object.create(null),seen=new Set();for(const [k,v] of Object.entries(x)){const key=label(k,64);need(/^[\x20-\x7e]+$/.test(key)&&!seen.has(key.toLowerCase()),'invalid_product_details');seen.add(key.toLowerCase());out[key]=label(v,300);}return out;}
 let price=null;if(d.price!=null){
  const p=d.price;need(p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).every(k=>['currency','amount_minor','discount_minor','bulk'].includes(k))&&Object.hasOwn(currencies,p.currency)&&integer(p.amount_minor,0,1e12),'invalid_price');
  const discount=p.discount_minor??null;need(discount===null||integer(discount,0,p.amount_minor),'invalid_price');
  let last=1,prev=discount??p.amount_minor;const bulk=p.bulk??[];need(Array.isArray(bulk)&&bulk.length<=10,'invalid_price');
  for(const x of bulk){need(x&&Object.keys(x).sort().join(',')==='min_quantity,unit_amount_minor'&&integer(x.min_quantity,last+1,1e6)&&integer(x.unit_amount_minor,0,prev),'invalid_price');last=x.min_quantity;prev=x.unit_amount_minor;}
  price={currency:p.currency,minor_unit_digits:currencies[p.currency],amount_minor:p.amount_minor,discount_minor:discount,bulk};
 }
 const sku=label(d.sku??'',64,true),seen=new Set(),combos=new Set(),input=d.variants??[];
 need(Array.isArray(input)&&input.length<=30,'invalid_product_details');
 const variants=input.map(v=>{
  need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>['sku','options','amount_minor'].includes(k)),'invalid_product_details');
  const code=label(v.sku,64),options=pairs(v.options),amount=v.amount_minor??null;
  need(/^[\x20-\x7e]+$/.test(code)&&Object.keys(options).length>=1&&Object.keys(options).length<=8&&Object.values(options).every(x=>/^[\x20-\x7e]+$/.test(x))&&(amount===null||price&&integer(amount,0,1e12)),'invalid_variant');
  const canonical=canonicalOptions(options),key=code.toLowerCase();
  need(!seen.has(key)&&!combos.has(canonical)&&key!==sku.toLowerCase(),'duplicate_variant');
  seen.add(key);combos.add(canonical);return {sku:code,options,amount_minor:amount};
 });
 return {description:label(d.description??'',3000,true),sku,specifications:pairs(d.specifications??{}),attributes:pairs(d.attributes??{}),variants,media:normalizedMedia,price};
}
export function canonicalOptions(options){
 return '{'+Object.entries(options).map(([k,v])=>[k.toLowerCase(),v.toLowerCase()]).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>JSON.stringify(k)+':'+JSON.stringify(v)).join(',')+'}';
}
export async function replaceBaseDetails(db,token,b,k,e,d){
 for(const x of [b,k,e])requireId(x);rev(d.expected_revision);const h=await hashToken(token),a=randomId(),details=normalizeBase(d.details),doc=JSON.stringify(details);need(doc.length<=16000,'invalid_product_details');const mapping=JSON.stringify(details.variants.length?details.variants.map(v=>({key:v.sku.toLowerCase(),options:canonicalOptions(v.options)})):[{key:'',options:'{}'}]);
 const r=await atomic(db,[
  db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,a.user_id,'product.details.replace',e.id,unixepoch() FROM catalogues c JOIN catalogue_entries e ON e.business_id=c.business_id AND e.catalogue_id=c.id LEFT JOIN product_details d ON d.business_id=e.business_id AND d.catalogue_id=e.catalogue_id AND d.entry_id=e.id JOIN ("+AUTH+") a WHERE c.business_id=? AND c.id=? AND e.id=? AND c.revision=? AND "+editable+" AND json_extract(d.details,'$.production') IS NULL AND NOT EXISTS(SELECT 1 FROM json_each(?) AS m WHERE NOT EXISTS(SELECT 1 FROM product_media_objects o WHERE o.business_id=c.business_id AND o.catalogue_id=c.id AND o.entry_id=e.id AND '/media/'||o.id=json_extract(m.value,'$.url'))) AND NOT EXISTS(SELECT 1 FROM inventory_items i WHERE i.business_id=c.business_id AND i.catalogue_id=c.id AND i.entry_id=e.id AND NOT EXISTS(SELECT 1 FROM json_each(?) m WHERE json_extract(m.value,'$.key')=i.variant_key AND json_extract(m.value,'$.options')=i.variant_options))").bind(a,b,h,b,k,e,d.expected_revision,JSON.stringify(details.media),mapping),
  db.prepare("INSERT INTO product_details SELECT ?,?,?,? WHERE "+witness+" ON CONFLICT(business_id,catalogue_id,entry_id) DO UPDATE SET details=excluded.details").bind(b,k,e,doc,a,b),
  db.prepare("UPDATE catalogues SET revision=revision+1 WHERE business_id=? AND id=? AND "+witness).bind(b,k,a,b),
  db.prepare("SELECT revision FROM catalogues WHERE business_id=? AND id=? AND "+witness).bind(b,k,a,b)
 ]);need(r[3].results.length===1,'catalogue_unavailable');return {entry_id:e,details,revision:r[3].results[0].revision};
}
export async function publicCatalogue(db,k,b=null){
 requireId(k);if(b)requireId(b);
 const r=await db.prepare("SELECT v.snapshot,v.version FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.id=? AND c.status='published' "+(b?"AND c.business_id=? ":"")+"AND NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=c.business_id AND p.publication=0) AND "+GUARD).bind(k,...(b?[b]:[])).first();need(r);return {...JSON.parse(r.snapshot),version:r.version};
}
// Single definition of "this personal storefront is publicly reachable"; followers reuse it so a follow can never outlive publication or suspension.
export const PUBLIC_PERSONAL_STOREFRONT="EXISTS(SELECT 1 FROM pcom_storefronts s JOIN catalogues c ON c.business_id=s.business_id AND c.id=s.catalogue_id JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE s.business_id=? AND c.status='published' AND EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=s.business_id AND p.publication=1) AND "+GUARD+")";
export async function publicPersonalCatalogue(db,b){
 requireId(b);const r=await db.prepare("SELECT c.id,v.snapshot,v.version FROM pcom_storefronts s JOIN catalogues c ON c.business_id=s.business_id AND c.id=s.catalogue_id JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE s.business_id=? AND c.status='published' AND EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=s.business_id AND p.publication=1) AND "+GUARD).bind(b).first();need(r);return {...JSON.parse(r.snapshot),version:r.version};
}

const owner=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'");
export async function storefrontView(db,token,b){
 requireId(b);const h=await hashToken(token),r=await atomic(db,[db.prepare("SELECT p.business_id FROM pcom_profiles p WHERE p.business_id=? AND EXISTS("+AUTH+")").bind(b,b,h),db.prepare("SELECT s.catalogue_id,s.revision,s.current_alias,CASE WHEN p.publication=1 AND c.status='published' THEN v.snapshot ELSE NULL END snapshot FROM pcom_storefronts s JOIN pcom_profiles p ON p.business_id=s.business_id JOIN catalogues c ON c.business_id=s.business_id AND c.id=s.catalogue_id LEFT JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE s.business_id=? AND EXISTS("+AUTH+")").bind(b,b,h)]);
 need(r[0].results.length===1);const s=r[1].results[0];if(!s)return {configured:false,revision:0,public:false};
 return {configured:true,revision:s.revision,catalogue_id:s.catalogue_id,alias:s.current_alias,path:'/shop/'+b,alias_path:'/s/'+s.current_alias,business_link_path:'/b/'+s.current_alias,public:!!s.snapshot,items:s.snapshot?JSON.parse(s.snapshot).entries.map(e=>({id:e.id,name:e.name,kind:e.kind,path:'/shop/'+b+'/item/'+e.id})):[]};
}
export async function configureStorefront(db,token,b,d){
 requireId(b);requireId(d.catalogue_id);const alias=d.alias,h=await hashToken(token),a=randomId();
 need(typeof alias==='string'&&/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(alias)&&!alias.includes('--')&&!/^[a-f0-9]{32}$/.test(alias)&&!['admin','api','assets','merchant','platform','shop','store','www','support','login','register','tentaship','infinicus'].includes(alias),'invalid_storefront_alias');
 need(Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=0,'invalid_revision');
 const r=await atomic(db,[
  db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,a.user_id,'pcom.storefront.configure',c.business_id,unixepoch() FROM catalogues c JOIN pcom_profiles p ON p.business_id=c.business_id JOIN ("+owner+") a LEFT JOIN pcom_storefronts s ON s.business_id=c.business_id WHERE c.business_id=? AND c.id=? AND "+editable+" AND COALESCE(s.revision,0)=? AND (s.catalogue_id IS NULL OR s.catalogue_id=c.id) AND NOT EXISTS(SELECT 1 FROM pcom_storefront_aliases z WHERE z.alias=? AND z.business_id<>c.business_id) AND NOT EXISTS(SELECT 1 FROM pcom_storefronts z WHERE z.current_alias=? AND z.business_id<>c.business_id) AND (EXISTS(SELECT 1 FROM pcom_storefront_aliases z WHERE z.alias=? AND z.business_id=c.business_id) OR (SELECT COUNT(*) FROM pcom_storefront_aliases WHERE business_id=c.business_id)<20)").bind(a,b,h,b,d.catalogue_id,d.expected_revision,alias,alias,alias),
  db.prepare("INSERT INTO pcom_storefronts SELECT ?,?,1,?,unixepoch() WHERE "+witness+" ON CONFLICT(business_id) DO UPDATE SET current_alias=excluded.current_alias,revision=pcom_storefronts.revision+CASE WHEN pcom_storefronts.current_alias<>excluded.current_alias THEN 1 ELSE 0 END").bind(b,d.catalogue_id,alias,a,b),
  db.prepare("INSERT INTO pcom_storefront_aliases SELECT ?,?,unixepoch() WHERE "+witness+" ON CONFLICT(alias) DO NOTHING").bind(alias,b,a,b),
  db.prepare("SELECT id FROM identity_audit WHERE id=? AND business_id=?").bind(a,b)
 ]);need(r[3].results.length===1,'storefront_unavailable');return storefrontView(db,token,b);
}
export async function resolveAlias(db,alias){
 const r=await db.prepare("SELECT a.business_id FROM pcom_storefront_aliases a JOIN pcom_storefronts s ON s.business_id=a.business_id JOIN catalogues c ON c.business_id=s.business_id AND c.id=s.catalogue_id JOIN pcom_profiles p ON p.business_id=s.business_id WHERE a.alias=? AND c.status='published' AND p.publication=1 AND "+GUARD).bind(alias).first();need(r);return r.business_id;
}

export async function createGroup(db,token,b,k,d){
 requireId(b);requireId(k);const h=await hashToken(token),id=randomId(),a=randomId(),name=label(d.name),kind=d.kind;
 need(['category','collection'].includes(kind),'invalid_group_kind');
 const r=await atomic(db,[
 db.prepare("INSERT INTO catalogue_groups SELECT ?,c.business_id,c.id,?,? FROM catalogues c WHERE c.business_id=? AND c.id=? AND "+editable+" AND EXISTS("+AUTH+") AND (SELECT COUNT(*) FROM catalogue_groups WHERE business_id=c.business_id AND catalogue_id=c.id)<100 ON CONFLICT(business_id,catalogue_id,kind,name) DO NOTHING").bind(id,kind,name,b,k,b,h),
 db.prepare("INSERT INTO identity_audit SELECT ?,g.business_id,a.user_id,'catalogue.group.create',g.id,unixepoch() FROM catalogue_groups g JOIN ("+AUTH+") a WHERE g.business_id=? AND g.catalogue_id=? AND g.id=?").bind(a,b,h,b,k,id),
 db.prepare("UPDATE catalogues SET revision=revision+1 WHERE business_id=? AND id=? AND "+witness).bind(b,k,a,b)
 ]);need(r[2].meta.changes===1,'catalogue_unavailable');return {id,kind,name};
}
export async function linkCollection(db,token,b,k,d,remove=false){
 for(const x of [b,k,d.collection_id,d.entry_id])requireId(x);
 const h=await hashToken(token),a=randomId(),g=d.collection_id,e=d.entry_id;
 const r=await atomic(db,[
 db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,a.user_id,?,e.id,unixepoch() FROM catalogues c JOIN catalogue_entries e ON e.business_id=c.business_id AND e.catalogue_id=c.id JOIN catalogue_groups g ON g.business_id=c.business_id AND g.catalogue_id=c.id JOIN ("+AUTH+") a WHERE c.business_id=? AND c.id=? AND e.id=? AND g.id=? AND g.kind='collection' AND "+editable+" AND (?=1 OR (SELECT COUNT(*) FROM catalogue_collection_entries WHERE business_id=c.business_id AND catalogue_id=c.id)<1000 OR EXISTS(SELECT 1 FROM catalogue_collection_entries WHERE business_id=c.business_id AND catalogue_id=c.id AND collection_id=g.id AND entry_id=e.id))").bind(a,remove?'catalogue.collection.unlink':'catalogue.collection.link',b,h,b,k,e,g,+remove),
 remove?db.prepare("DELETE FROM catalogue_collection_entries WHERE business_id=? AND catalogue_id=? AND collection_id=? AND entry_id=? AND "+witness).bind(b,k,g,e,a,b):db.prepare("INSERT INTO catalogue_collection_entries SELECT ?,?,?,? WHERE "+witness+" ON CONFLICT DO NOTHING").bind(b,k,g,e,a,b),
 db.prepare("UPDATE catalogues SET revision=revision+1 WHERE business_id=? AND id=? AND "+witness+" AND changes()=1").bind(b,k,a,b)
 ]);need(r[0].meta.changes===1,'catalogue_unavailable');return remove?{status:'removed'}:{collection_id:g,entry_id:e};
}
export async function renameEntry(db,token,b,k,e,d){
 for(const x of [b,k,e])requireId(x);rev(d.expected_revision);const name=label(d.name),h=await hashToken(token),a=randomId();
 const r=await atomic(db,[
 db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,a.user_id,'catalogue.entries.update',e.id,unixepoch() FROM catalogues c JOIN catalogue_entries e ON e.business_id=c.business_id AND e.catalogue_id=c.id JOIN ("+AUTH+") a WHERE c.business_id=? AND c.id=? AND e.id=? AND c.revision=? AND "+editable).bind(a,b,h,b,k,e,d.expected_revision),
 db.prepare("UPDATE catalogue_entries SET name=? WHERE business_id=? AND catalogue_id=? AND id=? AND "+witness+" RETURNING id,kind,name,category_id").bind(name,b,k,e,a,b),
 db.prepare("UPDATE catalogues SET revision=revision+1 WHERE business_id=? AND id=? AND "+witness).bind(b,k,a,b)
 ]);need(r[1].results.length===1,'catalogue_unavailable');return r[1].results[0];
}

// Dedicated upload route. D1 stays authoritative; R2 replica is created on
// authorized read. Revision, tenant, quota and audit are fenced in one batch.
export async function uploadCatalogueImage(db,token,b,k,e,d){
 for(const x of [b,k,e])requireId(x);rev(d.expected_revision);
 const h=await hashToken(token),alt=label(d.alt,200),encoded=d.base64;
 need(typeof encoded==='string'&&encoded.length>0&&encoded.length<=699052&&encoded.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(encoded),'invalid_upload');
 const row=await db.prepare("SELECT c.revision,d.details FROM catalogues c JOIN catalogue_entries e ON e.business_id=c.business_id AND e.catalogue_id=c.id LEFT JOIN product_details d ON d.business_id=e.business_id AND d.catalogue_id=e.catalogue_id AND d.entry_id=e.id WHERE c.business_id=? AND c.id=? AND e.id=? AND "+editable+" AND EXISTS("+AUTH+")").bind(b,k,e,b,h).first();
 need(row&&row.revision===d.expected_revision,'catalogue_unavailable');
 const details=row.details?JSON.parse(row.details):normalizeBase({}),id=randomId(),url='/media/'+id,a=randomId();
 need(Array.isArray(details.media)&&details.media.length<PRODUCT_PHOTO_LIMIT,'entry_media_limit');
 let raw;try{const decoded=atob(encoded);raw=Uint8Array.from(decoded,c=>c.charCodeAt(0));}catch{throw Error('invalid_upload');}
 // R02B: PNG (canonical re-encode), JPEG and WebP (structural rebuild, metadata dropped). The optional thumbnail is a second, independent object.
 let img,th=null;try{img=await sanitizeUploadImage(raw);}catch(e){if(e.message==='encoded_image_size_limit')throw e;throw Error('invalid_raster');}
 const png=img.bytes,width=img.width,height=img.height,sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),n=>n.toString(16).padStart(2,'0')).join('');
 const digest=await sha(png);
 if(d.thumbnail_base64!==undefined){const te=d.thumbnail_base64;need(typeof te==='string'&&te.length>0&&te.length<=131072&&te.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(te),'invalid_upload');
  let tr;try{tr=Uint8Array.from(atob(te),c=>c.charCodeAt(0));th=await sanitizeUploadImage(tr,480);}catch(e){throw Error('invalid_raster');}need(th.bytes.byteLength<=65536,'invalid_raster');th.id=randomId();th.url='/media/'+th.id;th.digest=await sha(th.bytes);}
 details.media.push({kind:'image',url,alt,...(th?{thumb:th.url}:{})});const doc=JSON.stringify(details);need(doc.length<=16000,'invalid_product_details');
 // R03B custody: with an R2 binding, bytes are written to R2 FIRST (idempotent, content-addressed, read back and verified) and D1 then records only metadata
 // plus the object reference; without a binding (legacy/local) the bytes stay in D1 and are also bounded by the D1 operational ceiling.
 const store=mediaStoreOf(db),toR2=!!(store&&store.mode==='r2'&&store.bucket);
 await assertDatabaseRoom(db);
 let r2key=null;if(toR2){r2key=await r2ObjectKey(store.namespace,b,digest);}
 const roomBytes=png.byteLength+(th?th.bytes.byteLength:0),room=mediaRoom(db,String(roomBytes),!toR2||!!th),bizRoom=businessMediaRoom(db,'c.business_id',String(roomBytes));
 if(toR2){await refuseIfRestricted(db,'media_bytes',png.byteLength);await putCanonical(store.bucket,r2key,png,digest);}
 const r=await atomic(db,[
  db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,a.user_id,'product.image.upload',?,unixepoch() FROM catalogues c JOIN catalogue_entries e ON e.business_id=c.business_id AND e.catalogue_id=c.id LEFT JOIN product_details d ON d.business_id=e.business_id AND d.catalogue_id=e.catalogue_id AND d.entry_id=e.id JOIN ("+AUTH+") a WHERE c.business_id=? AND c.id=? AND e.id=? AND c.revision=? AND "+editable+" AND COALESCE(json_array_length(d.details,'$.media'),0)<8 AND "+room.sql+" AND "+bizRoom.sql).bind(a,id,b,h,b,k,e,d.expected_revision,...room.args,...bizRoom.args),
  db.prepare("INSERT INTO product_media_objects SELECT ?,?,?,?,?,?,?,?,unixepoch() WHERE "+witness).bind(id,b,k,e,toR2?new Uint8Array([0]).buffer:png.buffer,width,height,digest,a,b),
  ...(toR2?[db.prepare("INSERT INTO product_media_r2 SELECT ?,?,?,?,unixepoch() WHERE "+witness).bind(id,b,r2key,png.byteLength,a,b)]:[]),
  // R02B: the thumbnail (<=64 KiB, <=480 px) is an ordinary immutable image object of the same entry, kept in D1 and counted by the same byte accounting.
  ...(th?[db.prepare("INSERT INTO product_media_objects SELECT ?,?,?,?,?,?,?,?,unixepoch() WHERE "+witness).bind(th.id,b,k,e,th.bytes.buffer,th.width,th.height,th.digest,a,b)]:[]),
  db.prepare("INSERT INTO product_details SELECT ?,?,?,? WHERE "+witness+" ON CONFLICT(business_id,catalogue_id,entry_id) DO UPDATE SET details=excluded.details").bind(b,k,e,doc,a,b),
  db.prepare("UPDATE catalogues SET revision=revision+1 WHERE business_id=? AND id=? AND "+witness).bind(b,k,a,b),
  db.prepare("SELECT revision FROM catalogues WHERE business_id=? AND id=? AND "+witness).bind(b,k,a,b)
 ]);const fin=r.at(-1);if(fin.results.length!==1){await refuseIfRestricted(db,'media_bytes',png.byteLength);if(!toR2)await refuseIfRestricted(db,'d1_media_bytes',png.byteLength);const used=await db.prepare("SELECT "+BIZ_MEDIA_USED('?')+" n").bind(b,b).first('n');need(used+png.byteLength<=bizRoom.args[0],'entry_media_limit');}need(fin.results.length===1,'catalogue_unavailable');return {id,url,width,height,revision:fin.results[0].revision};
}

// Business Link R02: standalone logo / cover. Owner only, reuses the immutable image engine (same re-encoding, size and capacity limits, R2 custody) with the
// reserved entry ids brand-logo / brand-cover. The image becomes part of the DRAFT design only; nothing is public until the normal publication approval path.
export async function uploadBrandImage(db,token,b,k,d){
 for(const x of [b,k])requireId(x);rev(d.expected_revision);need(d.role==='logo'||d.role==='cover','invalid_brand_role');
 const h=await hashToken(token),owner=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'"),encoded=d.base64;
 need(typeof encoded==='string'&&encoded.length>0&&encoded.length<=699052&&encoded.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(encoded),'invalid_upload');
 need(await db.prepare(owner).bind(b,h).first(),'not_found');
 const current=await readCatalogue(db,token,b,k);need(current.revision===d.expected_revision,'catalogue_unavailable');
 let raw;try{raw=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));}catch{throw Error('invalid_upload');}
 let img;try{img=await sanitizeUploadImage(raw,d.role==='logo'?512:1024);}catch(e){if(e.message==='encoded_image_size_limit')throw e;throw Error('invalid_raster');}
 const png=img.bytes,digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',png)),n=>n.toString(16).padStart(2,'0')).join('');
 const id=randomId(),a=randomId(),url='/media/'+id,entry='brand-'+d.role;
 const store=mediaStoreOf(db),toR2=!!(store&&store.mode==='r2'&&store.bucket);await assertDatabaseRoom(db);
 let r2key=null;if(toR2){r2key=await r2ObjectKey(store.namespace,b,digest);}
 const room=mediaRoom(db,String(png.byteLength),!toR2),bizRoom=businessMediaRoom(db,'c.business_id',String(png.byteLength));
 if(toR2){await refuseIfRestricted(db,'media_bytes',png.byteLength);await putCanonical(store.bucket,r2key,png,digest);}
 const link={logo:null,cover:null,gallery:[],updates:[],...(current.draft.storefront?.business_link??{}),[d.role]:url},doc=JSON.stringify({...(current.draft.storefront??{}),business_link:link,brand_images:{...(current.draft.storefront?.brand_images??{}),[d.role]:url}});need(doc.length<=14000,'invalid_design');
 const r=await atomic(db,[
  db.prepare("INSERT INTO identity_audit SELECT ?,c.business_id,u.user_id,'storefront.brand.image',c.id,unixepoch() FROM catalogues c JOIN ("+owner+") u WHERE c.business_id=? AND c.id=? AND c.revision=? AND "+editable+" AND "+room.sql+" AND "+bizRoom.sql).bind(a,b,h,b,k,d.expected_revision,...room.args,...bizRoom.args),
  db.prepare("INSERT INTO product_media_objects SELECT ?,?,?,?,?,?,?,?,unixepoch() WHERE "+witness).bind(id,b,k,entry,toR2?new Uint8Array([0]).buffer:png.buffer,img.width,img.height,digest,a,b),
  ...(toR2?[db.prepare("INSERT INTO product_media_r2 SELECT ?,?,?,?,unixepoch() WHERE "+witness).bind(id,b,r2key,png.byteLength,a,b)]:[]),
  db.prepare("INSERT INTO storefront_designs(business_id,catalogue_id,design) SELECT ?,?,? WHERE "+witness+" ON CONFLICT(business_id,catalogue_id) DO UPDATE SET design=excluded.design").bind(b,k,doc,a,b),
  db.prepare("UPDATE catalogues SET revision=revision+1 WHERE business_id=? AND id=? AND "+witness).bind(b,k,a,b)
 ]);
 need(r[0].meta.changes===1,'catalogue_unavailable');
 return readCatalogue(db,token,b,k);
}

// UAT-05C: owner-only, bounded cleanup of image objects that no draft product, catalogue version or review snapshot references and that
// are older than one hour. Migration 0045 enforces the same rule in a trigger, so this query is a convenience, not the only guard.
export const MEDIA_CLEANUP_BATCH=25;
export async function cleanupUnreferencedImages(db,token,b){
 requireId(b);const h=await hashToken(token),audit=randomId();
 const owner=AUTH.replace("m.role IN ('owner','manager')","m.role='owner'");
 const unref="o.business_id=? AND o.created_at<=unixepoch()-3600 AND NOT EXISTS(SELECT 1 FROM product_details d WHERE d.business_id=o.business_id AND d.details LIKE '%/media/'||o.id||'%') AND NOT EXISTS(SELECT 1 FROM storefront_designs s WHERE s.business_id=o.business_id AND s.design LIKE '%/media/'||o.id||'%') AND NOT EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=o.business_id AND v.snapshot LIKE '%/media/'||o.id||'%') AND NOT EXISTS(SELECT 1 FROM publication_reviews r WHERE r.business_id=o.business_id AND r.snapshot LIKE '%/media/'||o.id||'%')";
 need(await db.prepare(owner).bind(b,h).first(),'not_found');
 const found=await db.prepare("SELECT o.id,r.r2_key FROM product_media_objects o LEFT JOIN product_media_r2 r ON r.id=o.id WHERE "+unref+" ORDER BY o.created_at LIMIT ?").bind(b,MEDIA_CLEANUP_BATCH).all();
 const ids=(found.results||[]).map(r=>r.id),keys=[...new Set((found.results||[]).map(r=>r.r2_key).filter(Boolean))];
 if(!ids.length)return {removed:0,more:false,purge:[],purge_keys:[]};
 const total=await db.prepare("SELECT COUNT(*) n FROM product_media_objects o WHERE "+unref).bind(b).first();
 const r=await atomic(db,[
  db.prepare("INSERT INTO identity_audit SELECT ?,?,a.user_id,'product.image.cleanup',?,unixepoch() FROM ("+owner+") a").bind(audit,b,String(ids.length),b,h),
  ...ids.map(id=>db.prepare("DELETE FROM product_media_objects WHERE id=? AND business_id=? AND EXISTS(SELECT 1 FROM identity_audit WHERE id=?)").bind(id,b,audit))
 ]);
 // Trigger-maintained capacity counters also report changes, so count survivors instead of summing change counts.
 const left=await db.prepare("SELECT COUNT(*) n FROM product_media_objects WHERE business_id=? AND id IN ("+ids.map(()=>'?').join(',')+")").bind(b,...ids).first();
 const removed=ids.length-(left?.n||0);
 return {removed,more:(total?.n||0)>ids.length,purge:ids,purge_keys:keys};
}
