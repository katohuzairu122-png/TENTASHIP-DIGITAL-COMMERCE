// Explicit isolated test composition. No public deployment, fallback or generic SQL endpoint.
// Uses the existing institutional HTTP contract and D1-only command implementations.
import {GUARD,revokeMerchantSession} from './commercial-d1.mjs';
import {readFile} from 'node:fs/promises';
import {registerMerchant,loginMerchant} from './identity-d1.mjs';
import {estimateStoreOrder,submitStoreOrder,estimatePersonalCheckout} from './order-submit-d1.mjs';
import {merchantOrders,transitionMerchantOrder,guestOrder,guestOrderAlerts,cancelGuestOrder} from './order-http-d1.mjs';
import {confirmInstitutionalEnrollment} from './institutional-enrollment-d1.mjs';
import {startInstitutionalFactor,confirmInstitutionalFactor,loginInstitutional,institutionalSessionStatus,logoutInstitutional} from './institutional-mfa-d1.mjs';
import {revokeConversionConsent} from './quote-conversion-d1.mjs';
import {financeView,changeFinance,checkoutView,changeCheckoutProgress,submitPersonalCheckout,recoverPersonalCheckout,merchantCheckoutSettings} from './checkout-finance-http-d1.mjs';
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
  // Recursive strict JSON decoder: duplicate keys at every depth, bounded
  // arrays/objects, safe integers only; no floating-point money.
  const tok=/"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|[{}\[\]:,]|-?(?:0|[1-9][0-9]*)|true|false|null/gy;
  let pos=0,count=0;
  function next(){while(/[\x20\t\r\n]/.test(raw[pos]||''))pos++;tok.lastIndex=pos;const m=tok.exec(raw);if(!m)bad();pos=tok.lastIndex;return m[0];}
  function value(v,depth=0){
    if(depth>8||++count>2500)bad('invalid_request');
    if(v==='{'){const out=Object.create(null);let k=next();if(k==='}')return out;
      for(;;){if(k[0]!=='"')bad();const field=JSON.parse(k);if(Object.hasOwn(out,field)||/[\ud800-\udfff]/u.test(field)||next()!==':')bad('invalid_request');out[field]=value(next(),depth+1);const sep=next();if(sep==='}')return out;if(sep!==',')bad();k=next();}}
    if(v==='['){const out=[];let n=next();if(n===']')return out;for(;;){if(out.length>=100)bad('invalid_request');out.push(value(n,depth+1));const sep=next();if(sep===']')return out;if(sep!==',')bad();n=next();}}
    if(v[0]!=='"'&&!/^-?[0-9]+$/.test(v)&&!['true','false','null'].includes(v))bad();
    const parsed=JSON.parse(v);if(typeof parsed==='string'&&/[\ud800-\udfff]/u.test(parsed)||typeof parsed==='number'&&!Number.isSafeInteger(parsed))bad();return parsed;
  }
  const out=value(next());if(raw.slice(pos).trim()||!out||typeof out!=='object'||Array.isArray(out))bad('invalid_request');
  const required=keys.filter(k=>!k.endsWith('?')),allowed=keys.map(k=>k.replace(/\?$/,''));
  if(required.some(k=>!Object.hasOwn(out,k))||Object.keys(out).some(k=>!allowed.includes(k)))bad('invalid_request');
  return out;
}
const assets=Object.freeze({'/merchant/finance':['finance.html','text/html; charset=utf-8'],'/track-finance':['finance.html','text/html; charset=utf-8'],'/assets/finance.js':['finance.js','text/javascript; charset=utf-8'],'/merchant/orders':['orders.html','text/html; charset=utf-8'],'/track-order':['track.html','text/html; charset=utf-8'],'/assets/orders.js':['orders.js','text/javascript; charset=utf-8'],'/assets/track.js':['track.js','text/javascript; charset=utf-8'],'/assets/storefront.css':['storefront.css','text/css; charset=utf-8']});
const merchantAuth={
 '/api/v1/auth/register':['POST',['email','password'],(db,k,d,ip)=>registerMerchant(db,d.email,d.password,ip),201],
 '/api/v1/auth/login':['POST',['email','password'],(db,k,d,ip)=>loginMerchant(db,d.email,d.password,ip)],
 '/api/v1/auth/logout':['POST',[],async(db,k,d,ip,t)=>{await revokeMerchantSession(db,t);return {status:'logged_out'};}]
};
function commerceRoute(path,method){
 const pc=/^\/api\/v1\/public\/pcom\/storefront\/([a-f0-9]{32})\/(quote|orders|recover)$/.exec(path);
 if(pc){const [,b,action]=pc;return action==='quote'?['POST',['version','lines','mode','zone_code?'],(db,k,d,ip)=>estimatePersonalCheckout(db,b,d,ip)]:action==='recover'?['POST',[],(db,k,d,ip,t)=>recoverPersonalCheckout(db,b,t,ip)]:['POST',['version','lines','mode','request_token','consent','customer_name','customer_phone','delivery_destination','zone_code?'],(db,k,d,ip)=>submitPersonalCheckout(db,b,d,ip),'created'];}
 const settings=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/checkout$/.exec(path);
 if(settings)return ['GET',[],(db,k,d,ip,t)=>merchantCheckoutSettings(db,t,settings[1])];
 const privateOrder=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/orders\/([a-f0-9]{32})\/(finance|pcom-checkout)$/.exec(path);
 if(privateOrder){const [,b,o,kind]=privateOrder;
  if(kind==='finance')return method==='POST'?['POST',['action','amount_minor?','currency?','request_key?','mode?','expected_revision?'],(db,k,d,ip,t)=>changeFinance(db,t,b,o,d)]:['GET',[],(db,k,d,ip,t)=>financeView(db,t,b,o)];
  return method==='POST'?['POST',['state','expected_revision','reason_code?','zone_destination_verified?'],(db,k,d,ip,t)=>changeCheckoutProgress(db,t,b,o,d)]:['GET',[],(db,k,d,ip,t)=>checkoutView(db,t,b,o)];
 }
 const guestDetail=/^\/api\/v1\/public\/orders\/([a-f0-9]{32})\/(finance|pcom-checkout)$/.exec(path);
 if(guestDetail)return ['GET',[],(db,k,d,ip,t)=>(guestDetail[2]==='finance'?financeView:checkoutView)(db,t,null,guestDetail[1])];
 const merchant=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/orders(?:\/([a-f0-9]{32})(\/transition)?)?$/.exec(path);
 if(merchant){const [,b,o,transition]=merchant;return transition?['POST',['state','expected_revision','branch_id?'],(db,k,d,ip,t)=>transitionMerchantOrder(db,t,b,o,d)]:['GET',[],(db,k,d,ip,t)=>merchantOrders(db,t,b,o??null)];}
 const guest=/^\/api\/v1\/public\/orders\/([a-f0-9]{32})(\/cancel|\/alerts)?$/.exec(path);
 if(guest){const [,o,action]=guest;return action==='/cancel'?['POST',['expected_revision'],(db,k,d,ip,t)=>cancelGuestOrder(db,t,o,d.expected_revision)]:['GET',[],(db,k,d,ip,t)=>action==='/alerts'?guestOrderAlerts(db,t,o):guestOrder(db,t,o)];}
 const store=/^\/api\/v1\/public\/commerce\/store\/([a-f0-9]{32})\/(quote|orders)$/.exec(path);
 if(store){const [,c,action]=store;return action==='quote'?['POST',['version','lines'],(db,k,d)=>estimateStoreOrder(db,c,d)]:['POST',['version','lines','request_token'],(db,k,d,ip)=>submitStoreOrder(db,c,d,ip),'created'];}
 return null;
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
    if(Object.hasOwn(assets,url.pathname)){
      if(!['GET','HEAD'].includes(req.method))return reply(405,{error:'method_not_allowed'},{Allow:'GET, HEAD'});
      const [file,type]=assets[url.pathname];
      const content=await readFile(new URL('../../tcdc/static/'+file,import.meta.url));
      return new Response(req.method==='HEAD'?null:content,{status:200,headers:{...headers,'Content-Type':type,'Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"}});
    }
    const match=/^\/api\/v1\/public\/requests\/([a-f0-9]{32})\/conversion\/revoke$/.exec(url.pathname);
    const route=Object.hasOwn(institutional,url.pathname)?institutional[url.pathname]:match?['POST',['expected_revision'],(db,k,d,ip,t)=>revokeConversionConsent(db,match[1],t,d.expected_revision)]:Object.hasOwn(merchantAuth,url.pathname)?merchantAuth[url.pathname]:commerceRoute(url.pathname,req.method);
    if(!route)return reply(404,{error:'not_found'});
    if(req.method!==route[0])return reply(405,{error:'method_not_allowed'},{Allow:route[0]});
    const d=route[1].length?await body(req,route[1]):{};
    const result=await route[2](db,custody,d,ip,token);
    return reply(route[3]==='created'?(result.created?201:200):route[3]??200,result);
  }catch(e){
    if(e instanceof HttpFault)return reply(e.status,{error:e.message});
    const code=e?.message;
    if(code==='rate_limited_or_unavailable')return reply(429,{error:'rate_limited'});
    if(['invalid_credentials','platform_authentication_required'].includes(code))return reply(401,{error:'invalid_credentials'});
    if(code==='institutional_unavailable')return reply(403,{error:code});
    if(code==='institutional_enrollment_unavailable')return reply(400,{error:'invalid_enrollment'});
    if(['consent_not_revocable','invalid_revision','invalid_request_token'].includes(code))return reply(409,{error:'consent_not_revocable'});
    if(['invalid_checkout_quote','invalid_fulfilment','invalid_finance_event','invalid_customer_details','invalid_customer_phone','explicit_checkout_consent_required'].includes(code))return reply(400,{error:code});
    if(['checkout_mode_disabled','checkout_terms_changed','delivery_zone_unavailable','delivery_zone_not_applicable','delivery_currency_mismatch','checkout_amount_limit','finance_unavailable_or_balance_exceeded','fulfilment_unavailable_or_stale','delivery_unavailable_or_stale'].includes(code))return reply(409,{error:code});
    if(code==='not_found')return reply(404,{error:code});
    if(code==='authentication_required')return reply(401,{error:code});
    if(['invalid_email','invalid_password','invalid_reference','invalid_basket','invalid_transition','invalid_order','unsupported_order_line','duplicate_line','invalid_variant','unsupported_variant_options'].includes(code))return reply(400,{error:code});
    if(['account_unavailable','order_unavailable_or_stale','order_allocation_unavailable_or_stale','order_unavailable_or_terms_changed','publication_changed','idempotency_conflict','prices_not_displayed','mixed_currency_order','invalid_price','order_amount_limit'].includes(code))return reply(409,{error:code});
    return reply(503,{error:'storage_unavailable'});
  }
 };
}
