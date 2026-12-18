// Explicit isolated test composition. No public deployment, fallback or generic SQL endpoint.
// Uses the existing institutional HTTP contract and D1-only command implementations.
import {GUARD} from './commercial-d1.mjs';
import {confirmInstitutionalEnrollment} from './institutional-enrollment-d1.mjs';
import {startInstitutionalFactor,confirmInstitutionalFactor,loginInstitutional,institutionalSessionStatus,logoutInstitutional} from './institutional-mfa-d1.mjs';
import {revokeConversionConsent} from './quote-conversion-d1.mjs';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const reply=(status,data,extra={})=>new Response(JSON.stringify(data),{status,headers:{...headers,...extra}});
class HttpFault extends Error{constructor(status,code){super(code);this.status=status;}}
function bad(code='invalid_json'){throw new HttpFault(400,code);}
async function body(req,keys){
  if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw new HttpFault(415,'json_required');
  const reader=req.body?.getReader();if(!reader)bad();
  let bytes=0,chunks=[];
  try{for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.length;if(bytes>16384){await reader.cancel();bad('invalid_length');}chunks.push(value);}}finally{reader.releaseLock();}
  if(!bytes)bad('invalid_length');
  let raw;try{const buf=new Uint8Array(bytes);let off=0;for(const c of chunks){buf.set(c,off);off+=c.length;}raw=new TextDecoder('utf-8',{fatal:true}).decode(buf);}catch{bad();}
  // This route set accepts only flat objects with string/integer scalars.
  // Parse keys before JSON.parse so duplicate (including escaped) names fail closed.
  const tok=/"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|[{}\[\]:,]|-?(?:0|[1-9][0-9]*)/gy;
  let pos=0;
  function next(){while(/[\x20\t\r\n]/.test(raw[pos]||''))pos++;tok.lastIndex=pos;const m=tok.exec(raw);if(!m)bad();pos=tok.lastIndex;return m[0];}
  const out=Object.create(null);
  if(next()!=='{')bad();let k=next();
  if(k!=='}'){for(;;){if(k[0]!=='"')bad();const field=JSON.parse(k);if(Object.hasOwn(out,field)||!keys.includes(field)||next()!==':')bad('invalid_request');
    const v=next();if(v[0]!=='"'&&!/^-?[0-9]+$/.test(v))bad();const parsed=JSON.parse(v);if(typeof parsed==='string'&&/[\ud800-\udfff]/u.test(parsed)||typeof parsed==='number'&&!Number.isSafeInteger(parsed))bad();
    out[field]=parsed;const sep=next();if(sep==='}')break;if(sep!==',')bad();k=next();}}
  if(raw.slice(pos).trim()||Object.keys(out).length!==keys.length)bad('invalid_request');
  return out;
}
const institutional={
 '/api/v1/institutional/enrollment/confirm':['POST',['enrollment','password'],(db,k,d,ip)=>confirmInstitutionalEnrollment(db,d.enrollment,d.password,ip)],
 '/api/v1/institutional/mfa/start':['POST',['email','password','authorization'],(db,k,d,ip)=>startInstitutionalFactor(db,k,d.email,d.password,d.authorization,ip)],
 '/api/v1/institutional/mfa/confirm':['POST',['email','password','confirmation','code'],(db,k,d,ip)=>confirmInstitutionalFactor(db,k,d.email,d.password,d.confirmation,d.code,ip)],
 '/api/v1/institutional/login':['POST',['email','password','code'],(db,k,d,ip)=>loginInstitutional(db,k,d.email,d.password,d.code,ip)],
 '/api/v1/institutional/session':['GET',[],(db,k,d,ip,t)=>institutionalSessionStatus(db,k,t)],
 '/api/v1/institutional/logout':['POST',[],(db,k,d,ip,t)=>logoutInstitutional(db,k,t)]
};
// Explicitly inject trusted origin at transport boundary. Never trust request headers for IP.
export function createD1Application({db,custody,environment,origin}){
 if(environment!=='test'||typeof db?.prepare!=='function'||typeof db?.batch!=='function'||!(custody instanceof Uint8Array)||custody.length!==32||typeof origin!=='function')throw Error('isolated_test_composition_required');
 return async req=>{
  try{
    const url=new URL(req.url);
    if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))return reply(403,{error:'institutional_unavailable'});
    if(!await db.prepare("SELECT 1 AS ok WHERE "+GUARD).first())return reply(503,{error:'storage_unavailable'});
    const token=(req.headers.get('authorization')||'').startsWith('Bearer ')?req.headers.get('authorization').slice(7):'';
    const ip=origin(req);if(typeof ip!=='string'||!ip||ip.length>128)return reply(403,{error:'invalid_origin'});
    if(url.search)return reply(400,{error:'invalid_request'});
    const match=/^\/api\/v1\/public\/requests\/([a-f0-9]{32})\/conversion\/revoke$/.exec(url.pathname);
    const route=Object.hasOwn(institutional,url.pathname)?institutional[url.pathname]:match?['POST',['expected_revision'],(db,k,d,ip,t)=>revokeConversionConsent(db,match[1],t,d.expected_revision)]:null;
    if(!route)return reply(404,{error:'not_found'});
    if(req.method!==route[0])return reply(405,{error:'method_not_allowed'},{Allow:route[0]});
    const d=route[1].length?await body(req,route[1]):{};
    return reply(200,await route[2](db,custody,d,ip,token));
  }catch(e){
    if(e instanceof HttpFault)return reply(e.status,{error:e.message});
    const code=e?.message;
    if(code==='rate_limited_or_unavailable')return reply(429,{error:'rate_limited'});
    if(['invalid_credentials','platform_authentication_required'].includes(code))return reply(401,{error:'invalid_credentials'});
    if(code==='institutional_unavailable')return reply(403,{error:code});
    if(code==='institutional_enrollment_unavailable')return reply(400,{error:'invalid_enrollment'});
    if(['consent_not_revocable','invalid_revision','invalid_request_token'].includes(code))return reply(409,{error:'consent_not_revocable'});
    return reply(503,{error:'storage_unavailable'});
  }
 };
}
