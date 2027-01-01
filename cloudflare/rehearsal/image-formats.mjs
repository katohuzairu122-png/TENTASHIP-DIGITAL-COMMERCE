// TCDC-CUSTOMER-ORDER-R02B: format-aware image admission for merchant product pictures.
// PNG keeps the existing canonical re-encoder (png-integrity.mjs). JPEG and WebP are admitted by STRUCTURE: the Worker parses the container, rejects
// everything it does not understand and REBUILDS the file from an allowlist of segments, so EXIF/GPS, ICC, XMP, comments, thumbnails and trailing
// bytes are dropped. This is container validation, NOT pixel decoding: a structurally valid file could still fail to decode in a browser. Every
// stored picture is served with a server-chosen Content-Type, `nosniff` and a sandbox CSP. Pictures stay in the existing `png` column (legacy name).
import {inspectPng,canonicalUploadPng} from './png-integrity.mjs';
export const MAX_IMAGE_BYTES=524288;
const PNG_SIG=[137,80,78,71,13,10,26,10];
const isPng=b=>b.length>8&&PNG_SIG.every((v,i)=>b[i]===v);
const isJpeg=b=>b.length>4&&b[0]===0xff&&b[1]===0xd8&&b[2]===0xff;
const ascii=(b,o)=>String.fromCharCode(b[o],b[o+1],b[o+2],b[o+3]);
const isWebp=b=>b.length>=20&&ascii(b,0)==='RIFF'&&ascii(b,8)==='WEBP';
export function sniffImage(b){if(!(b instanceof Uint8Array))return null;return isPng(b)?'png':isJpeg(b)?'jpeg':isWebp(b)?'webp':null;}
export const IMAGE_MIME={png:'image/png',jpeg:'image/jpeg',webp:'image/webp'};
export const imageMime=b=>IMAGE_MIME[sniffImage(b)]||'application/octet-stream';
const fail=()=>{throw Error('invalid_raster');};
const concat=parts=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const p of parts){out.set(p,o);o+=p.length;}return out;};

// ---- JPEG -------------------------------------------------------------------------------------------------------------------------------
// Allowed: baseline/extended/progressive Huffman 8-bit (SOF0/1/2), 1 or 3 components. Everything else (arithmetic, lossless, hierarchical, 12-bit) is refused.
const SOF_OK=new Set([0xc0,0xc1,0xc2]);
export function sanitizeJpeg(input,sideLimit=1024){
 if(!isJpeg(input)||input.length>4*MAX_IMAGE_BYTES)fail();
 const out=[Uint8Array.of(0xff,0xd8)];let p=2,width=0,height=0,sawSof=false,scans=0,ended=false;
 while(p<input.length){
  if(input[p]!==0xff)fail();
  while(input[p]===0xff&&p<input.length)p++;            // fill bytes
  const marker=input[p++];if(marker===undefined||marker===0x00)fail();
  if(marker===0xd9){ended=true;break;}                     // EOI: anything after it is dropped
  if(marker===0xd8||(marker>=0xd0&&marker<=0xd7)||marker===0x01)fail();   // no nested SOI / stray RST / TEM
  if(p+2>input.length)fail();const len=(input[p]<<8)|input[p+1];if(len<2||p+len>input.length)fail();
  const fixed=Uint8Array.of(0xff,marker,...input.subarray(p,p+len));
  if(SOF_OK.has(marker)){
   if(sawSof||len<11)fail();if(input[p+2]!==8)fail();height=(input[p+3]<<8)|input[p+4];width=(input[p+5]<<8)|input[p+6];const comps=input[p+7];
   if(!width||!height||width>sideLimit||height>sideLimit||(comps!==1&&comps!==3)||len!==8+comps*3)fail();sawSof=true;out.push(fixed);p+=len;
  }else if(marker===0xdb||marker===0xc4||marker===0xdd){out.push(fixed);p+=len;}   // DQT, DHT, DRI
  else if(marker===0xda){                                                          // SOS: header then entropy-coded data up to the next real marker
   if(!sawSof)fail();out.push(fixed);p+=len;const start=p;
   while(p<input.length){if(input[p]===0xff){const n=input[p+1];if(n===undefined)fail();if(n===0x00||(n>=0xd0&&n<=0xd7)){p+=2;continue;}if(n===0xff){p++;continue;}break;}p++;}
   if(p>=input.length)fail();out.push(input.slice(start,p));scans++;if(scans>64)fail();
  }else if((marker>=0xe0&&marker<=0xef)||marker===0xfe){p+=len;}                    // APPn (EXIF, ICC, XMP...) and COM: dropped
  else fail();                                                                      // unknown, arithmetic (DAC), DNL, DHP, EXP and all other SOFn
 }
 if(!ended||!sawSof||!scans)fail();out.push(Uint8Array.of(0xff,0xd9));const bytes=concat(out);if(bytes.length>MAX_IMAGE_BYTES)throw Error('encoded_image_size_limit');
 return {bytes,width,height,format:'jpeg'};
}
function jpegInfo(b){try{const r=sanitizeJpeg(b,4096);return r.bytes.length===b.length&&r.bytes.every((v,i)=>v===b[i])?{width:r.width,height:r.height,format:'jpeg'}:null;}catch{return null;}}

// ---- WebP -------------------------------------------------------------------------------------------------------------------------------
const le32=(b,o)=>(b[o]|(b[o+1]<<8)|(b[o+2]<<16)|(b[o+3]<<24))>>>0;
const put32=(n)=>Uint8Array.of(n&255,(n>>>8)&255,(n>>>16)&255,(n>>>24)&255);
const fourcc=s=>Uint8Array.of(s.charCodeAt(0),s.charCodeAt(1),s.charCodeAt(2),s.charCodeAt(3));
function webpChunks(b){
 if(!isWebp(b))fail();const riff=le32(b,4);if(riff+8!==b.length||riff%2)fail();
 const chunks=[];let p=12;
 while(p<b.length){if(p+8>b.length)fail();const type=ascii(b,p),size=le32(b,p+4);if(p+8+size>b.length)fail();chunks.push({type,data:b.subarray(p+8,p+8+size)});p+=8+size+(size&1);if(chunks.length>16)fail();}
 if(p!==b.length||!chunks.length)fail();return chunks;
}
function vp8Dims(d){ // lossy keyframe: 3-byte tag, start code 9d 01 2a, then 14-bit width and height
 if(d.length<10||(d[0]&1)!==0||d[3]!==0x9d||d[4]!==0x01||d[5]!==0x2a)fail();return {width:(d[6]|(d[7]<<8))&0x3fff,height:(d[8]|(d[9]<<8))&0x3fff};}
function vp8lDims(d){ // lossless: signature 0x2f then 14-bit width-1, height-1
 if(d.length<5||d[0]!==0x2f)fail();const v=le32(d,1);return {width:(v&0x3fff)+1,height:((v>>>14)&0x3fff)+1};}
const wrapChunk=(type,data)=>concat([fourcc(type),put32(data.length),data,data.length&1?Uint8Array.of(0):new Uint8Array(0)]);
export function sanitizeWebp(input,sideLimit=1024){
 if(input.length>4*MAX_IMAGE_BYTES)fail();const chunks=webpChunks(input);
 const get=t=>chunks.filter(c=>c.type===t);
 const bitstream=[...get('VP8 '),...get('VP8L')];if(bitstream.length!==1)fail();
 const alpha=get('ALPH');if(alpha.length>1||(alpha.length&&bitstream[0].type!=='VP8 '))fail();
 const x=get('VP8X');if(x.length>1)fail();
 if(x.length){if(chunks[0].type!=='VP8X'||x[0].data.length!==10||(x[0].data[0]&0x02))fail();}   // animated images are refused
 else if(chunks.length!==1)fail();
 for(const c of chunks)if(!['VP8X','VP8 ','VP8L','ALPH','ICCP','EXIF','XMP '].includes(c.type))fail();   // unknown chunks are refused, not skipped
 const dims=bitstream[0].type==='VP8 '?vp8Dims(bitstream[0].data):vp8lDims(bitstream[0].data);
 if(!dims.width||!dims.height||dims.width>sideLimit||dims.height>sideLimit)fail();
 if(x.length){const cw=1+(x[0].data[4]|(x[0].data[5]<<8)|(x[0].data[6]<<16)),ch=1+(x[0].data[7]|(x[0].data[8]<<8)|(x[0].data[9]<<16));if(cw!==dims.width||ch!==dims.height)fail();}
 const parts=[];
 if(alpha.length){const v=new Uint8Array(10);v[0]=0x10;const w=dims.width-1,h=dims.height-1;v[4]=w&255;v[5]=(w>>8)&255;v[6]=(w>>16)&255;v[7]=h&255;v[8]=(h>>8)&255;v[9]=(h>>16)&255;parts.push(wrapChunk('VP8X',v),wrapChunk('ALPH',alpha[0].data));}
 parts.push(wrapChunk(bitstream[0].type,bitstream[0].data));          // ICCP, EXIF and XMP are dropped
 const body=concat([fourcc('WEBP'),...parts]),bytes=concat([fourcc('RIFF'),put32(body.length),body]);
 if(bytes.length>MAX_IMAGE_BYTES)throw Error('encoded_image_size_limit');
 return {bytes,width:dims.width,height:dims.height,format:'webp'};
}
function webpInfo(b){try{const r=sanitizeWebp(b,4096);return r.bytes.length===b.length&&r.bytes.every((v,i)=>v===b[i])?{width:r.width,height:r.height,format:'webp'}:null;}catch{return null;}}

// ---- shared entry points -------------------------------------------------------------------------------------------------------------------
// Admission: returns {bytes,width,height,format} with every byte rebuilt by the server.
export async function sanitizeUploadImage(input,sideLimit=1024){
 if(!(input instanceof Uint8Array)||!input.length||input.length>4*MAX_IMAGE_BYTES)fail();
 const f=sniffImage(input);
 if(f==='png'){const r=await canonicalUploadPng(input,sideLimit);return {bytes:r.png,width:r.width,height:r.height,format:'png'};}
 if(f==='jpeg')return sanitizeJpeg(input,sideLimit);
 if(f==='webp')return sanitizeWebp(input,sideLimit);
 fail();
}
// Verification of already-stored bytes (reads, replicas, recovery): true only for an already-canonical file of a supported format.
export function inspectImage(b){
 if(!(b instanceof Uint8Array)||!b.length||b.length>MAX_IMAGE_BYTES)return null;
 const f=sniffImage(b);
 if(f==='png'){const i=inspectPng(b);return i?{width:i.width,height:i.height,format:'png'}:null;}
 if(f==='jpeg')return jpegInfo(b);
 if(f==='webp')return webpInfo(b);
 return null;
}
