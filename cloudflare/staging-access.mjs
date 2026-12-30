// Dedicated synthetic staging gate. Access identity is not application
// authorization: existing merchant and named-MFA checks remain mandatory.
const EMAIL=/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const HOST='commerce-staging.tentaship.com';
const ISSUER='https://infinicus-security-preview-pages.cloudflareaccess.com';
// Owner-approved Access session ceilings: restricted production 24h (2026-12-27), staging 7 days (2026-12-30).
// Both are independent of application and MFA sessions.
export const ACCESS_MAX_LIFETIME_SECONDS=24*60*60;
export const STAGING_ACCESS_MAX_LIFETIME_SECONDS=7*24*60*60;
const deny=()=>null;
function need(ok){if(!ok)throw Error('staging_access_denied');}
function decode(s){
 need(typeof s==='string'&&/^[A-Za-z0-9_-]+$/.test(s)&&s.length%4!==1);
 const raw=atob(s.replace(/-/g,'+').replace(/_/g,'/'));
 const b=Uint8Array.from(raw,c=>c.charCodeAt(0));
 // Reject noncanonical alternate encodings of the signed bytes.
 need(btoa(raw).replace(/=+$/,'').replace(/\+/g,'-').replace(/\//g,'_')===s);
 return b;
}
function object(b){const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));need(x&&typeof x==='object'&&!Array.isArray(x));return x;}
async function boundedJson(response){
 need(response.status===200&&response.body);
 const n=response.headers.get('content-length');need(n===null||(/^\d+$/.test(n)&&Number(n)<=65536));
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();throw Error('staging_access_denied');}chunks.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 return object(bytes);
}
export const PRODUCTION_HOST='tentaship.uk';
// UAT-05E/F: restricted PRODUCTION mode. Same Access gate and deny-by-default boundary as staging, on the official Commerce host only,
// with its own Access audience, issuer and allowlist. It never serves anonymous traffic; opening public onboarding is a separate,
// Owner-authorised change that is NOT part of this mode.
export function stagingConfig(env){
 const production=env.TCDC_ENVIRONMENT==='production';
 if(production){
  need(env.TCDC_RUNTIME==='restricted-production-v1'&&env.TCDC_EXPIRY_ENABLED==='0');
  need(env.TCDC_PUBLIC_HOST===PRODUCTION_HOST&&/^https:\/\/[a-z0-9-]{1,63}\.cloudflareaccess\.com$/.test(env.TCDC_ACCESS_ISSUER??'')&&/^[a-f0-9]{64}$/.test(env.TCDC_ACCESS_AUD??''));
  need(typeof env.TCDC_PRODUCTION_ACCESS_EMAILS==='string'&&env.TCDC_PRODUCTION_ACCESS_EMAILS.length<=8192);
  const list=JSON.parse(env.TCDC_PRODUCTION_ACCESS_EMAILS);
  need(Array.isArray(list)&&list.length>=1&&list.length<=20&&list.every(x=>typeof x==='string'&&x.length<=254&&EMAIL.test(x))&&new Set(list).size===list.length);
  return {host:PRODUCTION_HOST,issuer:env.TCDC_ACCESS_ISSUER,audience:env.TCDC_ACCESS_AUD,emails:new Set(list),maxLifetime:ACCESS_MAX_LIFETIME_SECONDS};
 }
 need(env.TCDC_ENVIRONMENT==='staging'&&env.TCDC_RUNTIME==='restricted-staging-v1'&&env.TCDC_EXPIRY_ENABLED==='0');
 need(env.TCDC_STAGING_HOST===HOST&&env.TCDC_ACCESS_ISSUER===ISSUER&&/^[a-f0-9]{64}$/.test(env.TCDC_ACCESS_AUD??''));
 need(typeof env.TCDC_STAGING_ACCESS_EMAILS==='string'&&env.TCDC_STAGING_ACCESS_EMAILS.length<=8192);
 const emails=JSON.parse(env.TCDC_STAGING_ACCESS_EMAILS);
 need(Array.isArray(emails)&&emails.length>=1&&emails.length<=20&&emails.every(x=>typeof x==='string'&&x.length<=254&&EMAIL.test(x))&&new Set(emails).size===emails.length);
 return {host:HOST,issuer:ISSUER,audience:env.TCDC_ACCESS_AUD,emails:new Set(emails),maxLifetime:STAGING_ACCESS_MAX_LIFETIME_SECONDS};
}
// Accept a signed browser application cookie only when the assertion header
// is absent. A present but invalid header must never fall back to a cookie.
function assertionOf(req){
 const header=req.headers.get('cf-access-jwt-assertion');
 if(header!==null)return header;
 const cookies=req.headers.get('cookie')??'';
 need(cookies.length<=32768);
 const values=cookies.split(';').map(s=>s.trim()).filter(s=>s.startsWith('CF_Authorization=')).map(s=>s.slice('CF_Authorization='.length));
 need(values.length===1);
 return values[0];
}
// Bounded, per-fetcher cache of the issuer's signing keys (see createStagingBoundary). The map is keyed by the fetch function so isolates
// share it and independent test fixtures never do. Nothing here widens trust: keys always come from the fixed issuer URL.
export const KEY_CACHE_TTL_SECONDS=600,KEY_REFRESH_COOLDOWN_SECONDS=30,KEY_STALE_SECONDS=3600;
const keyCaches=new WeakMap();
const tagged=(stage,cause)=>Object.assign(Error('staging_access_denied'),{stage,cause});
async function fetchKeyDocument(cfg,fetchKeys){
 let res;
 for(let attempt=0;attempt<2;attempt++){
  try{
   // Workers with the pinned compatibility date reject redirect:'error' before I/O. Manual mode never follows redirects; boundedJson requires HTTP 200.
   res=await fetchKeys(cfg.issuer+'/cdn-cgi/access/certs',{method:'GET',redirect:'manual',signal:AbortSignal.timeout(5000),headers:{Accept:'application/json'}});
  }catch(x){if(attempt===1)throw tagged('signing_keys',x);continue;}
  if(res.status>=500&&attempt===0){try{await res.body?.cancel();}catch{}continue;}
  break;
 }
 let doc;
 try{doc=await boundedJson(res);need(Array.isArray(doc.keys)&&doc.keys.length>=1&&doc.keys.length<=16);}catch(x){throw tagged('signing_key_response',x);}
 return doc;
}
async function loadKeys(cfg,fetchKeys,t,kid){
 let byIssuer=keyCaches.get(fetchKeys);if(!byIssuer){byIssuer=new Map();keyCaches.set(fetchKeys,byIssuer);}
 let entry=byIssuer.get(cfg.issuer);if(!entry){entry={doc:null,at:0,pending:null};byIssuer.set(cfg.issuer,entry);}
 if(entry.doc&&t>=entry.at&&t-entry.at<KEY_CACHE_TTL_SECONDS){
  const known=entry.doc.keys.some(k=>k&&k.kid===kid);
  if(known||t-entry.at<KEY_REFRESH_COOLDOWN_SECONDS)return entry.doc;
 }
 if(!entry.pending){
  entry.pending=fetchKeyDocument(cfg,fetchKeys).then(doc=>{entry.doc=doc;entry.at=t;return doc;}).finally(()=>{entry.pending=null;});
 }
 try{return await entry.pending;}
 catch(x){
  // Stale-if-error: keys published within the last hour remain valid evidence for a signature check while the issuer is unreachable.
  if(entry.doc&&t>=entry.at&&t-entry.at<KEY_CACHE_TTL_SECONDS+KEY_STALE_SECONDS&&entry.doc.keys.some(k=>k&&k.kid===kid))return entry.doc;
  throw x;
 }
}
export function createStagingBoundary(env,{fetchKeys=fetch,now=()=>Math.floor(Date.now()/1000),onDenied=()=>{}}={}){
 const cfg=stagingConfig(env);
 return async req=>{
  let stage='origin';
  try{
   const u=new URL(req.url),origin='https://'+cfg.host;
   need(u.origin===origin&&u.hostname===cfg.host&&!u.username&&!u.password);
   need(['GET','HEAD','POST','PUT','PATCH','DELETE'].includes(req.method));
   // Access sessions are cookie-backed at the edge; protect guest mutation
   // endpoints as well as bearer-authenticated merchant endpoints.
   if(!['GET','HEAD'].includes(req.method))need(req.headers.get('origin')===origin&&req.headers.get('sec-fetch-site')!=='cross-site');
   stage='assertion';
   const assertion=assertionOf(req);
   need(typeof assertion==='string'&&assertion.length<=16384);
   stage='token_format';
   const parts=assertion.split('.');need(parts.length===3);
   const [header,payload,sig]=parts,h=object(decode(header)),p=object(decode(payload));
   stage='token_header';
   need(h.alg==='RS256'&&typeof h.kid==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(h.kid)&&!Object.hasOwn(h,'crit')&&!Object.hasOwn(h,'jku')&&!Object.hasOwn(h,'jwk')&&!Object.hasOwn(h,'x5u')&&!Object.hasOwn(h,'b64'));
   stage='claims';
   const t=now();need(Number.isSafeInteger(t));
   stage='issuer';
   need(p.iss===cfg.issuer);
   stage='audience';
   need(Array.isArray(p.aud)&&p.aud.length>=1&&p.aud.length<=8&&p.aud.every(x=>typeof x==='string')&&p.aud.includes(cfg.audience));
   stage='identity';
   need(p.type==='app'&&typeof p.sub==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(p.sub)&&typeof p.email==='string'&&cfg.emails.has(p.email.toLowerCase()));
   stage='lifetime';
   need(Number.isSafeInteger(p.iat)&&Number.isSafeInteger(p.exp)&&p.iat<=t+30&&p.exp>t&&p.exp>p.iat&&p.exp-p.iat<=cfg.maxLifetime);
   stage='not_before';
   if(Object.hasOwn(p,'nbf'))need(Number.isSafeInteger(p.nbf)&&p.nbf<=t+30&&p.nbf<p.exp);
   // Issuer and JWKS URL are fixed by configuration, never taken from the token.
   // A page load issues about ten asset requests at once; fetching the Access keys per request made a single transient failure drop a
   // stylesheet (403) while the HTML rendered. Keys are cached briefly, concurrent loads share one fetch, a transient failure is retried
   // once, and an unknown key id can force at most one refresh per cooldown. Verification itself is unchanged: every token is still
   // checked against the issuer's published keys.
   stage='signing_keys';
   let doc;
   try{doc=await loadKeys(cfg,fetchKeys,t,h.kid);}catch(x){stage=x&&x.stage||stage;throw x;}
   stage='signing_key_selection';
   const matches=doc.keys.filter(x=>x&&x.kid===h.kid);need(matches.length===1);
   const k=matches[0];need(k.kty==='RSA'&&(k.alg===undefined||k.alg==='RS256')&&(k.use===undefined||k.use==='sig')&&!Object.hasOwn(k,'d'));
   const modulus=decode(k.n),exponent=decode(k.e);need(modulus.length>=256&&modulus.length<=512&&exponent.length>=1&&exponent.length<=4);
   stage='signature';
   const signature=decode(sig);need(signature.length===modulus.length);
   stage='signature_key_import';
   const key=await crypto.subtle.importKey('jwk',{kty:'RSA',n:k.n,e:k.e,alg:'RS256',ext:true},{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
   stage='signature';
   need(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,signature,new TextEncoder().encode(header+'.'+payload)));
   // Pseudonymous rate-limit origin; do not log or persist Access email/JWT.
   const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(cfg.issuer+'|'+p.sub));
   return 'access:'+Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
  }catch{try{onDenied(stage);}catch{}return deny();}
 };
}
