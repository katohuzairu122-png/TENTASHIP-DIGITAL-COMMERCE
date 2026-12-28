// TCDC-PROMO-P3: private media for administrator promotions (migration 0048 table promotion_media; bytes live only in private R2).
// Upload: named-MFA operator only. Images are re-encoded to a canonical PNG (metadata and ancillary chunks dropped); videos must be a structurally
// valid, self-contained, non-fragmented MP4 (H.264 video, optional AAC audio) within 2 MiB and 30 s. The object is written to R2 and read back
// before the metadata row exists, so a row never points at missing or altered bytes. Serving: public only while a PUBLISHED promotion uses the
// object; operators may preview any object. Every read re-verifies size and SHA-256 and re-checks authority after the storage round trip.
// Structural validation is not decoding: it cannot prove a stream plays, only that the container is bounded and inert. Responses are served with
// nosniff, a sandboxing CSP and same-origin resource policy, so a malformed file can only fail to play.
import {atomic,randomId,requireId} from './commercial-d1.mjs';
import {need} from './onboarding-d1.mjs';
import {namedGovernanceScope} from './institutional-mfa-d1.mjs';
import {canonicalUploadPng} from './png-integrity.mjs';
import {mediaStoreOf} from './r2-media-d1.mjs';

export const VIDEO_MAX_BYTES=2097152,VIDEO_MAX_MS=30000,IMAGE_SIDE_LIMIT=1600,MEDIA_ROW_LIMIT=60;
const hex=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),n=>n.toString(16).padStart(2,'0')).join('');
const fail=()=>{throw new Error('invalid_promotion_media');};
const u32=(b,o)=>(b[o]*16777216)+(b[o+1]<<16|b[o+2]<<8|b[o+3]);
const tag=(b,o)=>String.fromCharCode(b[o],b[o+1],b[o+2],b[o+3]);
// Bounded box walker: 32-bit sizes only (no 64-bit or to-end boxes except a final to-end box at top level), every box inside its parent.
function boxes(b,start,end,top=false){
  const out=[];let o=start;
  while(o<end){
    if(end-o<8)fail();
    let size=u32(b,o);const type=tag(b,o+4);
    if(size===0){need(top&&type==='mdat','invalid_promotion_media');size=end-o;}
    if(size===1||size<8||o+size>end)fail();
    out.push({type,start:o+8,end:o+size});o+=size;
    if(out.length>64)fail();
  }
  return out;
}
const one=(list,type)=>{const m=list.filter(x=>x.type===type);if(m.length!==1)fail();return m[0];};
const maybe=(list,type)=>{const m=list.filter(x=>x.type===type);if(m.length>1)fail();return m[0]??null;};
const BRANDS=new Set(['isom','iso2','mp41','mp42','avc1','M4V ','dash']);
export function inspectMp4(b){
  if(!(b instanceof Uint8Array)||b.length<32||b.length>VIDEO_MAX_BYTES)fail();
  const top=boxes(b,0,b.length,true);
  need(top[0].type==='ftyp'&&top[0].end-top[0].start>=8&&BRANDS.has(tag(b,top[0].start)),'invalid_promotion_media');
  for(const t of top)if(!['ftyp','moov','mdat','free','skip'].includes(t.type))fail();   // no fragments, no external references
  const moov=one(top,'moov');if(!top.some(t=>t.type==='mdat'))fail();
  const kids=boxes(b,moov.start,moov.end),mvhd=one(kids,'mvhd'),v=b[mvhd.start];
  need(v===0||v===1,'invalid_promotion_media');
  const tsOff=mvhd.start+(v===1?20:12),timescale=u32(b,tsOff);
  const durRaw=v===1?u32(b,tsOff+4)*4294967296+u32(b,tsOff+8):u32(b,tsOff+4);
  if(!(timescale>0)||!(durRaw>0))fail();
  const duration_ms=Math.round(durRaw*1000/timescale);
  if(duration_ms<1||duration_ms>VIDEO_MAX_MS)fail();
  const traks=kids.filter(x=>x.type==='trak');if(traks.length<1||traks.length>2)fail();
  let video=null,audio=0;
  for(const tr of traks){
    const tk=boxes(b,tr.start,tr.end),tkhd=one(tk,'tkhd'),mdia=one(tk,'mdia'),md=boxes(b,mdia.start,mdia.end),hdlr=one(md,'hdlr'),kind=tag(b,hdlr.start+8);
    const minf=one(md,'minf'),mi=boxes(b,minf.start,minf.end),dinf=one(mi,'dinf'),dref=one(boxes(b,dinf.start,dinf.end),'dref');
    const count=u32(b,dref.start+4);if(count<1||count>4)fail();
    for(const e of boxes(b,dref.start+8,dref.end)){if(e.type!=='url '||!(b[e.start+3]&1))fail();}      // media must be inside this file
    const stbl=one(mi,'stbl'),stsd=one(boxes(b,stbl.start,stbl.end),'stsd'),entry=boxes(b,stsd.start+8,stsd.end)[0];if(!entry)fail();
    if(kind==='vide'){
      if(video||!['avc1','avc3'].includes(entry.type))fail();
      const w=tkhd,ver=b[w.start],off=w.start+(ver===1?88:76);if(ver>1||off+8>tkhd.end)fail();
      const width=u32(b,off)>>>16,height=u32(b,off+4)>>>16;if(width<1||height<1||width>4096||height>4096)fail();
      video={width,height};
    }else if(kind==='soun'){if(++audio>1||entry.type!=='mp4a')fail();}
    else fail();
  }
  if(!video)fail();
  return {width:video.width,height:video.height,duration_ms};
}

const text=(x,min,max)=>{need(typeof x==='string'&&!/[\x00-\x1f\x7f\ud800-\udfff]/u.test(x),'invalid_promotion_media');const v=x.trim(),n=[...v].length;need(n>=min&&n<=max,'invalid_promotion_media');return v;};
const SHAPE=r=>({id:r.id,kind:r.kind,content_type:r.content_type,size_bytes:r.size_bytes,width:r.width,height:r.height,duration_ms:r.duration_ms??null,alt_text:r.alt_text,created_at:r.created_at});
async function objectKey(namespace,digest){requireId(namespace);return hex(new TextEncoder().encode('tcdc:promo:'+namespace+':'+digest));}
async function putVerified(bucket,key,bytes,digest,type){
  try{
    let have=await bucket.get(key);
    if(!have){try{await bucket.put(key,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:type}});}catch{/* an identical concurrent writer is fine; verified below */}have=await bucket.get(key);}
    need(have&&have.size===bytes.length&&await hex(await have.arrayBuffer())===digest);
  }catch{throw new Error('media_unavailable');}
}
export async function uploadPromotionMedia(db,key,token,d){
  const s=await namedGovernanceScope(db,key,token,'pcom.write');
  need(d&&['image','video'].includes(d.kind),'invalid_promotion_media');
  const alt=text(d.alt,1,200),enc=d.base64;
  need(typeof enc==='string'&&enc.length>0&&enc.length<=Math.ceil(VIDEO_MAX_BYTES/3)*4&&enc.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(enc),'invalid_promotion_media');
  let raw;try{raw=Uint8Array.from(atob(enc),c=>c.charCodeAt(0));}catch{fail();}
  const store=mediaStoreOf(db);need(store?.bucket&&typeof store.namespace==='string','media_unavailable');
  let bytes,meta,type;
  if(d.kind==='image'){
    let r;try{r=await canonicalUploadPng(raw,IMAGE_SIDE_LIMIT);}catch{fail();}
    bytes=r.png;meta={width:r.width,height:r.height,duration_ms:null};type='image/png';
  }else{meta=inspectMp4(raw);bytes=raw;type='video/mp4';}
  const digest=await hex(bytes),r2key=await objectKey(store.namespace,digest);
  const existing=()=>db.prepare("SELECT m.* FROM promotion_media m WHERE m.r2_key=? AND "+s.sql).bind(r2key,...s.args).first();
  const have=await existing();if(have)return {...SHAPE(have),reused:true};            // identical bytes: same object, the first alt text stays
  if((await db.prepare('SELECT COUNT(*) n FROM promotion_media').first('n'))>=MEDIA_ROW_LIMIT)throw new Error('promotion_media_limit');   // before any storage write
  await putVerified(store.bucket,r2key,bytes,digest,type);
  const id=randomId();
  try{
    const r=await atomic(db,[
      db.prepare("INSERT INTO promotion_media SELECT ?,?,?,?,?,?,?,?,?,?,?,unixepoch() WHERE "+s.sql+" RETURNING id")
        .bind(id,d.kind,type,bytes.length,digest,r2key,meta.width,meta.height,meta.duration_ms,alt,s.a.id,...s.args),
      db.prepare("INSERT INTO platform_events(actor,action,target,reason,created_at) SELECT ?,?,?,?,unixepoch() WHERE changes()=1").bind(s.actor,'promotion.media.upload',id,d.kind)
    ]);
    need(r[0].results.length===1,'platform_authentication_required');
  }catch(e){
    const m=String(e?.message??'');
    if(m.includes('promotion media limit'))throw new Error('promotion_media_limit');
    if(m.includes('UNIQUE')){const again=await existing();if(again)return {...SHAPE(again),reused:true};}
    throw e;
  }
  return {...SHAPE(await db.prepare("SELECT * FROM promotion_media WHERE id=?").bind(id).first()),reused:false};
}
export async function listPromotionMedia(db,key,token){
  const s=await namedGovernanceScope(db,key,token,'pcom.write');
  const r=await atomic(db,[db.prepare("SELECT 1 ok WHERE "+s.sql).bind(...s.args),
    db.prepare("SELECT m.*,(SELECT COUNT(*) FROM promotions p WHERE p.media_id=m.id OR p.poster_id=m.id) uses FROM promotion_media m WHERE "+s.sql+" ORDER BY m.created_at DESC,m.id LIMIT "+MEDIA_ROW_LIMIT).bind(...s.args)]);
  need(r[0].results.length===1,'platform_authentication_required');
  return {media:r[1].results.map(x=>({...SHAPE(x),in_use:x.uses})),limit:MEDIA_ROW_LIMIT};
}
// scope===null: public read (only while a published promotion uses the object). Otherwise the operator scope from namedGovernanceScope.
export async function readPromotionMedia(db,id,scope=null){
  requireId(id);const store=mediaStoreOf(db);
  const pub="m.id=? AND EXISTS(SELECT 1 FROM promotions p WHERE p.state='published' AND (p.media_id=m.id OR p.poster_id=m.id))";
  const where=scope?"m.id=? AND "+scope.sql:pub,args=scope?[id,...scope.args]:[id];
  const row=await db.prepare("SELECT m.content_type,m.size_bytes,m.sha256,m.r2_key FROM promotion_media m WHERE "+where).bind(...args).first();
  need(row,'not_found');need(store?.bucket,'media_unavailable');
  let bytes;
  try{const o=await store.bucket.get(row.r2_key);need(o&&o.size===row.size_bytes);bytes=new Uint8Array(await o.arrayBuffer());need(bytes.length===row.size_bytes&&await hex(bytes)===row.sha256);}
  catch{throw new Error('media_unavailable');}
  // Authority is checked again after the storage round trip: a promotion withdrawn meanwhile is not served.
  need(await db.prepare("SELECT 1 ok FROM promotion_media m WHERE "+where).bind(...args).first(),'not_found');
  return {bytes,content_type:row.content_type};
}
// Single-range support (browsers, notably Safari, need it to play and seek a video).
export function mediaResponse(req,{bytes,content_type},headers){
  const base={...headers,'Content-Type':content_type,'Accept-Ranges':'bytes','Content-Security-Policy':"default-src 'none'; sandbox",'Cross-Origin-Resource-Policy':'same-origin'};
  const range=req.headers.get('range');
  if(range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(range);let a,b;
    if(m&&(m[1]||m[2])){if(m[1]===''){a=Math.max(0,bytes.length-Number(m[2]));b=bytes.length-1;}else{a=Number(m[1]);b=m[2]===''?bytes.length-1:Math.min(Number(m[2]),bytes.length-1);}}
    if(!m||a===undefined||!(a<=b)||a>=bytes.length)return new Response(null,{status:416,headers:{...base,'Content-Range':'bytes */'+bytes.length}});
    return new Response(req.method==='HEAD'?null:bytes.slice(a,b+1),{status:206,headers:{...base,'Content-Range':`bytes ${a}-${b}/${bytes.length}`,'Content-Length':String(b-a+1)}});
  }
  return new Response(req.method==='HEAD'?null:bytes,{status:200,headers:{...base,'Content-Length':String(bytes.length)}});
}
