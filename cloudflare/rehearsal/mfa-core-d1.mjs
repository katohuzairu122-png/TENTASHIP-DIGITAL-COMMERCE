// NEW-TDC-05: merchant TOTP primitives (RFC 6238, SHA-1, 6 digits, 30 s). Seeds are sealed with AES-256-GCM; the key is a Worker secret.
import {createCipheriv,createDecipheriv,createHmac,createHash,randomBytes,timingSafeEqual} from 'node:crypto';
const AAD='TCDC:merchant:totp:v1:',ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const sha=v=>createHash('sha256').update(v).digest('hex');
// Key ring. Byte 0 of every sealed seed is the version of the key that sealed it. Version 1 is the original shared custody key
// (TCDC_MFA_CUSTODY, kept decrypt-capable for upgrade compatibility); rotated keys use versions 2..255 and are never reused.
export function keyRing(legacy,rotated=null,previous=null){
  const ok=k=>k instanceof Uint8Array&&k.length===32,keys=new Map();
  if(!ok(legacy))throw Error('mfa_unavailable');
  keys.set(1,legacy);
  for(const e of [rotated,previous]){
    if(e===null)continue;
    if(!e||!ok(e.key)||!Number.isInteger(e.version)||e.version<2||e.version>255||keys.has(e.version))throw Error('mfa_unavailable');
    for(const k of keys.values())if(Buffer.compare(Buffer.from(k),Buffer.from(e.key))===0)throw Error('mfa_unavailable');
    keys.set(e.version,e.key);
  }
  if(previous&&!rotated)throw Error('mfa_unavailable');
  return {active:rotated?rotated.version:1,keys};
}
const asRing=k=>k instanceof Uint8Array?keyRing(k):(k&&k.keys instanceof Map&&k.keys.has(k.active)?k:(()=>{throw Error('mfa_unavailable');})());
// Worker environment -> ring. Optional secrets: TCDC_MERCHANT_MFA_KEY (hex32) + TCDC_MERCHANT_MFA_KEY_VERSION, and the retiring pair
// TCDC_MERCHANT_MFA_KEY_PREVIOUS + TCDC_MERCHANT_MFA_KEY_PREVIOUS_VERSION. Absent => version 1 only (unchanged behaviour).
export function ringFromEnv(env,legacy){
  const hex=(v)=>{if(typeof v!=='string'||!/^[0-9a-f]{64}$/i.test(v))throw Error('mfa_unavailable');return Buffer.from(v,'hex');};
  const ver=v=>{if(typeof v!=='string'||!/^[0-9]{1,3}$/.test(v))throw Error('mfa_unavailable');return Number(v);};
  const rot=env.TCDC_MERCHANT_MFA_KEY?{key:hex(env.TCDC_MERCHANT_MFA_KEY),version:ver(env.TCDC_MERCHANT_MFA_KEY_VERSION)}:null;
  const prev=env.TCDC_MERCHANT_MFA_KEY_PREVIOUS?{key:hex(env.TCDC_MERCHANT_MFA_KEY_PREVIOUS),version:ver(env.TCDC_MERCHANT_MFA_KEY_PREVIOUS_VERSION)}:null;
  return keyRing(legacy,rot,prev);
}
export const seedVersion=hex=>parseInt(String(hex).slice(0,2),16);
export function sealSeed(keyOrRing,userId,seed){
  const ring=asRing(keyOrRing),key=Buffer.from(ring.keys.get(ring.active));
  const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(Buffer.from(AAD+userId));
  const out=Buffer.concat([Buffer.from([ring.active]),nonce,c.update(seed),c.final(),c.getAuthTag()]);
  // Exact-size ArrayBuffer: D1/Miniflare cannot serialise a pooled Buffer view.
  return out.buffer.slice(out.byteOffset,out.byteOffset+out.length);
}
export function openSeed(keyOrRing,userId,hex){
  const ring=asRing(keyOrRing);if(typeof hex!=='string'||!/^[0-9a-f]{98}$/i.test(hex))throw Error('mfa_unavailable');
  const raw=Buffer.from(hex,'hex'),k=ring.keys.get(raw[0]);if(!k)throw Error('mfa_unavailable');
  try{const d=createDecipheriv('aes-256-gcm',Buffer.from(k),raw.subarray(1,13));d.setAAD(Buffer.from(AAD+userId));d.setAuthTag(raw.subarray(33));return Buffer.concat([d.update(raw.subarray(13,33)),d.final()]);}catch{throw Error('mfa_unavailable');}
}
export function base32(seed){let bits=0,value=0,out='';for(const b of seed){value=(value<<8)|b;bits+=8;while(bits>=5){bits-=5;out+=ALPHABET[(value>>>bits)&31];}}if(bits)out+=ALPHABET[(value<<(5-bits))&31];return out;}
// Returns the accepted time-step counter (strictly greater than `last`) within ±1 step, or null. Constant-time comparison over the window.
export function totpCounter(seed,code,now,last){
  if(typeof code!=='string'||!/^[0-9]{6}$/.test(code))return null;
  let result=null;
  for(let n=Math.max(0,Math.floor(now/30)-1);n<=Math.floor(now/30)+1;n++){
    const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const mac=createHmac('sha1',seed).update(b).digest(),o=mac[19]&15;
    const v=String((mac.readUInt32BE(o)&0x7fffffff)%1000000).padStart(6,'0');
    if(timingSafeEqual(Buffer.from(v),Buffer.from(code))&&n>last)result=n;
  }
  return result;
}
export function totpCode(seed,now){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(Math.floor(now/30)));const mac=createHmac('sha1',seed).update(b).digest(),o=mac[19]&15;return String((mac.readUInt32BE(o)&0x7fffffff)%1000000).padStart(6,'0');}
const RECOVERY=/^[A-Z2-7]{5}-?[A-Z2-7]{5}$/;
export function newRecoveryCodes(n=8){return Array.from({length:n},()=>{const s=base32(randomBytes(7)).slice(0,10);return s.slice(0,5)+'-'+s.slice(5);});}
export const recoveryDigest=c=>sha('recovery:'+c.replace('-','').toUpperCase());
export function classifyCode(code){
  if(typeof code!=='string'||code.length>16)return null;
  const c=code.trim().toUpperCase();
  if(/^[0-9]{6}$/.test(c))return {kind:'totp',code:c};
  if(RECOVERY.test(c))return {kind:'recovery',code:c.length===10?c.slice(0,5)+'-'+c.slice(5):c};
  return null;
}
