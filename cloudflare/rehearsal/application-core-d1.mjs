import {reconcileFinance} from './checkout-finance-http-d1.mjs';
// Explicit isolated test composition. No public deployment, fallback or generic SQL endpoint.
// Uses the existing institutional HTTP contract and D1-only command implementations.
import {GUARD,AUTH,hashToken,revokeMerchantSession} from './commercial-d1.mjs';
import {accountStatus,requestVerification,confirmVerification,requestRecovery,resetPassword,sendRegistrationVerification,accountEmailFor,notifySecurityChange,correctEmail,verificationRequired} from './account-recovery-d1.mjs';
import {deliverySummary} from './email-outcomes-d1.mjs';
import {disabledMailer} from './email-d1.mjs';
import {mfaStart,mfaConfirm,mfaDisable,mfaRegenerate} from './merchant-mfa-d1.mjs';
import {registerMerchant,loginMerchant,changePassword,revokeAllSessions,resumeSession,touchSession,sessionStatus,reauthenticate,requireRecentAuth} from './identity-d1.mjs';
import {estimateStoreOrder,submitStoreOrder,estimatePersonalCheckout} from './order-submit-d1.mjs';
import {merchantOrders,transitionMerchantOrder,guestOrder,guestOrderAlerts,cancelGuestOrder} from './order-http-d1.mjs';
import {confirmInstitutionalEnrollment} from './institutional-enrollment-d1.mjs';
import {startInstitutionalFactor,confirmInstitutionalFactor,loginInstitutional,institutionalSessionStatus,logoutInstitutional,institutionalPublicStatus,activateNamedAuthority,listOwnerAdministrators,changeOwnerAdministrator} from './institutional-mfa-d1.mjs';
import {revokeConversionConsent} from './quote-conversion-d1.mjs';
import {quoteCheckout,checkoutOptions} from './quote-checkout-d1.mjs';
import {getProfileDetails,putProfileDetails,publicProfile,getCatalogueOrder,putCatalogueOrder,listNotices,markNoticeRead,getOrderingPreference,putOrderingPreference} from './profile-extras-d1.mjs';
import {getContact,putContact,publicContact,publicLinks,guestOrderLinks,shareDeliveryLocation,guestDeliveryLocationStatus,merchantOrderLinks} from './contact-links-d1.mjs';
import {guestMessages,merchantMessages,guestPostMessage,merchantPostMessage} from './request-messages-d1.mjs';
import {financeView,changeFinance,checkoutView,changeCheckoutProgress,submitPersonalCheckout,recoverPersonalCheckout,merchantCheckoutSettings} from './checkout-finance-http-d1.mjs';
import {bindCapacity,parseCapacity,capacitySnapshot,reconcileCapacity} from './capacity-d1.mjs';
import {accountView,updateAccount,profileList,createProfile,profileView,profileLocations,addLocation,renameLocation,retireLocation,renameBusiness,merchantInbox,merchantEntitlement,changeWorkspace} from './onboarding-d1.mjs';
import {readCatalogue,createCatalogue,updateCatalogue,updateBusinessLinkDesign,uploadBrandImage,createEntry,replaceBaseDetails,publicCatalogue,publicPersonalCatalogue,storefrontView,configureStorefront,resolveAlias} from './catalogue-authoring-d1.mjs';
import {stockView,initializeStock,reconcileStock} from './inventory-authoring-d1.mjs';
import {overview} from './merchant-overview-d1.mjs';
import {publishDraft} from './catalogue-stock-d1.mjs';
import {withdrawCatalogue} from './commercial-d1.mjs';
import {freeOnboardingPolicy,setFreeOnboardingPolicy} from './free-onboarding-d1.mjs';
import {catalogueSettings,configureCheckout} from './commerce-settings-d1.mjs';
import {requestView,submitRequestHttp,merchantRequestAction,guestRequestAction,authorizeRequestHttp,convertRequestHttp} from './request-http-d1.mjs';
import {createGroup,linkCollection,renameEntry,uploadCatalogueImage,cleanupUnreferencedImages} from './catalogue-authoring-d1.mjs';
import {qrView,createQR,changeQR,resolveQR,businessLinkInsights} from './qr-d1.mjs';
import {renderMenuPage} from './menu-page-d1.mjs';
import {annotateProfiles,publicationStatus,submitReview,setEntryState,duplicateEntry,previewMenu,listReviews,readReview,decideReview} from './publication-governance-d1.mjs';
import {renderCommerce,orderingOpen} from './storefront-commerce-d1.mjs';
import {estimateTableOrder,submitTableOrder,recoverTableOrder} from './table-order-d1.mjs';
import {discoverStoreRequests,bookingResources} from './booking-submission-d1.mjs';
import {requestAlerts} from './request-http-d1.mjs';
import {attendanceAnalytics} from './booking-attendance-analytics-d1.mjs';
import {serviceRule,serviceQueue} from './service-schedule-d1.mjs';
import {previewRequestHttp} from './request-http-d1.mjs';
import {readNamedPlatform,changeNamedPlatform} from './institutional-mfa-d1.mjs';
import {listPromotions,readPromotion,createPromotion,editPromotion,transitionPromotion,publicPromotions} from './promotions-d1.mjs';
import {uploadPromotionMedia,listPromotionMedia,readPromotionMedia,mediaResponse} from './promotion-media-d1.mjs';
import {namedGovernanceScope as promoScope} from './institutional-mfa-d1.mjs';
import {privacyCases,policyDrafts,policyReviews,incidentUpdates,auditPage} from './delegated-governance-d1.mjs';
import {expireBranchHolds,reserveInternal,transitionInternal,inventoryHistory,compensateAcceptedOrder} from './transaction-integrity-d1.mjs';
import {enqueueExpiryJob} from './expiry-jobs-d1.mjs';
import * as TS from './trust-support-d1.mjs';
import * as FOL from './followers-d1.mjs';
import {
    discoveryConsent,
    updateDiscoveryConsent,
    searchDiscovery
} from './discovery-d1.mjs';

import {imageMime} from './image-formats.mjs';
import {getOrderLimit,putOrderLimit} from './order-limits-d1.mjs';
import {listSubscriptions,subscribe as notifySubscribe,verify as notifyVerify,revoke as notifyRevoke,dispatchDue,disabledNotifier,merchantNotificationSummary} from './notifications-d1.mjs';
import {downloadStorefrontQR,destinationQR}
from './storefront-qr-d1.mjs';

const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
// UAT-04A session cookie: HttpOnly, SameSite=Strict, Path=/api, lifetime = remaining server session. __Host- prefix only over https.
const cookieName=url=>url.protocol==='https:'?'__Host-tcdc_session':'tcdc_session';
const sessionCookie=(url,value,maxAge)=>`${cookieName(url)}=${value}; Path=${url.protocol==='https:'?'/':'/api'}; HttpOnly; SameSite=Strict; Max-Age=${Math.max(0,maxAge)}${url.protocol==='https:'?'; Secure':''}`;
const readCookie=(req,url)=>{const n=cookieName(url);for(const part of (req.headers.get('cookie')||'').split(';')){const i=part.indexOf('=');if(i>0&&part.slice(0,i).trim()===n)return part.slice(i+1).trim();}return '';};
// Administrator sign-in lasts 24 hours and survives a page reload. The cookie only lets the console re-read the SAME server session; every
// administration route still requires the bearer token, so the cookie alone authorizes nothing.
const ADMIN_SESSION_SECONDS=86400;
const adminCookieName=url=>url.protocol==='https:'?'__Host-tcdc_admin':'tcdc_admin';
const adminCookie=(url,value,maxAge)=>`${adminCookieName(url)}=${value}; Path=${url.protocol==='https:'?'/':'/api'}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${url.protocol==='https:'?'; Secure':''}`;
const readAdminCookie=(req,url)=>{const n=adminCookieName(url);for(const part of (req.headers.get('cookie')||'').split(';')){const i=part.indexOf('=');if(i>0&&part.slice(0,i).trim()===n)return part.slice(i+1).trim();}return '';};
const reply=(status,data,extra={})=>new Response(JSON.stringify(data),{status,headers:{...headers,...extra}});
class HttpFault extends Error{constructor(status,code){super(code);this.status=status;}}
function bad(code='invalid_json'){throw new HttpFault(400,code);}
async function body(req,keys,limit=16384){
  if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw new HttpFault(415,'json_required');
  const reader=req.body?.getReader();if(!reader)bad();
  let bytes=0,chunks=[];
  try{for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.length;if(bytes>limit){await reader.cancel();bad('invalid_length');}chunks.push(value);}}finally{reader.releaseLock();}
  if(!bytes)bad('invalid_length');
  let raw;try{const buf=new Uint8Array(bytes);let off=0;for(const c of chunks){buf.set(c,off);off+=c.length;}raw=new TextDecoder('utf-8',{fatal:true}).decode(buf);}catch{bad();}
  // Recursive strict JSON decoder: duplicate keys at every depth, bounded
  // arrays/objects, safe integers only; no floating-point money.
  const tok=/"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|[{}\[\]:,]|-?(?:0|[1-9][0-9]*)|true|false|null/gy;
  let pos=0,count=0;
  function next(){while(/[\x20\t\r\n]/.test(raw[pos]||''))pos++;if(limit>16384&&raw[pos]==='"'){let end=pos+1;while(end<raw.length){const c=raw[end++];if(c==='\\'){end++;continue;}if(c==='"'){const value=raw.slice(pos,end);try{JSON.parse(value);}catch{bad();}pos=end;return value;}}bad();}tok.lastIndex=pos;const m=tok.exec(raw);if(!m)bad();pos=tok.lastIndex;return m[0];}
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
const assets=Object.freeze({
 '/app.webmanifest':['app.webmanifest','application/manifest+json'],
 '/app-sw.js':['app-sw.js','text/javascript; charset=utf-8'],
 '/assets/app-install.js':['app-install.js','text/javascript; charset=utf-8'],
 '/assets/app-192.png':['app-192.png','image/png'],
 '/assets/app-512.png':['app-512.png','image/png'],
 '/transactions':['transactions-native.html','text/html; charset=utf-8'],
 '/assets/transactions.js':['transactions.js','text/javascript; charset=utf-8'],

'/discover':['discovery.html','text/html; charset=utf-8'],'/help':['help.html','text/html; charset=utf-8'],'/assets/help.js':['help.js','text/javascript; charset=utf-8'],
'/assets/discovery.js':['discovery.js','text/javascript; charset=utf-8'],'/assets/customer-shell.js':['customer-shell.js','text/javascript; charset=utf-8'],'/platform/governance':['governance.html','text/html; charset=utf-8'],'/platform/governance/incidents':['governance.html','text/html; charset=utf-8'],'/platform/governance/privacy':['governance.html','text/html; charset=utf-8'],'/platform/governance/policies':['governance.html','text/html; charset=utf-8'],'/platform/governance/audit':['governance.html','text/html; charset=utf-8'],'/platform/publication-reviews':['platform.html','text/html; charset=utf-8'],'/platform/verification':['platform.html','text/html; charset=utf-8'],'/platform/businesses':['platform.html','text/html; charset=utf-8'],'/platform/reports':['platform.html','text/html; charset=utf-8'],'/platform/customer-cases':['platform.html','text/html; charset=utf-8'],'/platform/announcements':['platform.html','text/html; charset=utf-8'],'/platform/promotions':['platform.html','text/html; charset=utf-8'],'/platform/media':['platform.html','text/html; charset=utf-8'],'/platform/settings':['platform.html','text/html; charset=utf-8'],'/platform/incidents':['platform.html','text/html; charset=utf-8'],'/platform/administrators':['platform.html','text/html; charset=utf-8'],'/platform/audit':['platform.html','text/html; charset=utf-8'],'/platform/infrastructure':['platform.html','text/html; charset=utf-8'],'/platform/profile':['platform.html','text/html; charset=utf-8'],'/platform/lifecycle':['platform.html','text/html; charset=utf-8'],'/assets/governance.js':['governance.js','text/javascript; charset=utf-8'],'/platform':['platform.html','text/html; charset=utf-8'],'/assets/platform.js':['platform.js','text/javascript; charset=utf-8'],'/assets/requests.js':['requests.js','text/javascript; charset=utf-8'],'/track-request':['requests.html','text/html; charset=utf-8'],'/assets/commerce.js':['commerce.js','text/javascript; charset=utf-8'],'/merchant/personal':['pcom-identity.html','text/html; charset=utf-8'],'/assets/pcom-identity.js':['pcom-identity.js','text/javascript; charset=utf-8'],'/assets/merchant.css':['merchant.css','text/css; charset=utf-8'],'/merchant/finance':['finance.html','text/html; charset=utf-8'],'/track-finance':['finance.html','text/html; charset=utf-8'],'/assets/finance.js':['finance.js','text/javascript; charset=utf-8'],'/merchant/orders':['orders.html','text/html; charset=utf-8'],'/track-order':['track.html','text/html; charset=utf-8'],'/assets/orders.js':['orders.js','text/javascript; charset=utf-8'],'/assets/track.js':['track.js','text/javascript; charset=utf-8'],'/assets/storefront.css':['storefront.css','text/css; charset=utf-8'],'/assets/i18n.js':['i18n.js','text/javascript; charset=utf-8'],'/assets/i18n-attendance.js':['i18n-attendance.js','text/javascript; charset=utf-8'],'/assets/i18n-shell.js':['i18n-shell.js','text/javascript; charset=utf-8'],'/assets/i18n-messages.js':['i18n-messages.js','text/javascript; charset=utf-8']});
// Explicit canonical administration pages (same protected HTML shell).
const merchantAuth={
 '/api/v1/auth/register':['POST',['email','password'],async(db,k,d,ip,t,m,df)=>{const u=await registerMerchant(db,d.email,d.password,ip);await sendRegistrationVerification(db,u.id,ip,m,df);return u;},201],
 '/api/v1/auth/login':['POST',['email','password','code?'],(db,k,d,ip,t,m,df,r)=>loginMerchant(db,d.email,d.password,ip,{key:r,code:d.code})],
 '/api/v1/auth/mfa/start':['POST',['password'],(db,k,d,ip,t,m,df,r)=>mfaStart(db,r,t,d.password,ip)],
 '/api/v1/auth/mfa/confirm':['POST',['code'],(db,k,d,ip,t,m,df,r)=>mfaConfirm(db,r,t,d.code,ip)],
 '/api/v1/auth/mfa/recovery-codes':['POST',['password','code'],async(db,k,d,ip,t,m,df,r)=>{const who=m.mode==='provider'?await accountEmailFor(db,t):null;const out=await mfaRegenerate(db,r,t,d.password,d.code,ip);await notifySecurityChange(db,who,'recovery_codes_regenerated',m,df);return out;}],
 '/api/v1/auth/mfa/disable':['POST',['password','code'],async(db,k,d,ip,t,m,df,r)=>{const who=m.mode==='provider'?await accountEmailFor(db,t):null;const out=await mfaDisable(db,r,t,d.password,d.code,ip);await notifySecurityChange(db,who,'mfa_disabled',m,df);return out;}],
 '/api/v1/auth/password':['POST',['current_password','new_password'],async(db,k,d,ip,t,m,df)=>{const who=m.mode==='provider'?await accountEmailFor(db,t):null;const r=await changePassword(db,t,d.current_password,d.new_password,ip);await notifySecurityChange(db,who,'password_changed',m,df);return r;}],
 '/api/v1/auth/account':['GET',[],(db,k,d,ip,t,m)=>accountStatus(db,t,m)],
 '/api/v1/auth/email/correct':['POST',['new_email','password'],(db,k,d,ip,t,m)=>correctEmail(db,t,d.password,d.new_email,ip,m)],
 '/api/v1/auth/verify-email/request':['POST',[],(db,k,d,ip,t,m)=>requestVerification(db,t,ip,m)],
 '/api/v1/auth/verify-email/confirm':['POST',['token'],(db,k,d,ip)=>confirmVerification(db,d.token,ip)],
 '/api/v1/auth/recovery/request':['POST',['email'],(db,k,d,ip,t,m,df)=>requestRecovery(db,d.email,ip,m,df)],
 '/api/v1/auth/recovery/reset':['POST',['token','new_password'],(db,k,d,ip,t,m,df)=>resetPassword(db,d.token,d.new_password,ip,m,df)],
 '/api/v1/auth/session/status':['GET',[],(db,k,d,ip,t)=>sessionStatus(db,t)],
 '/api/v1/auth/session/reauthenticate':['POST',['password'],(db,k,d,ip,t)=>reauthenticate(db,t,d.password,ip)],
 '/api/v1/auth/sessions/revoke-all':['POST',[],(db,k,d,ip,t)=>revokeAllSessions(db,t)],
 '/api/v1/auth/logout':['POST',[],async(db,k,d,ip,t)=>{await revokeMerchantSession(db,t);return {status:'logged_out'};}]
};
const profileFields=['account_name','phone','business_name','legal_identity','workspace','operating_model','activity','country','timezone','request_key'];
function authoringRoute(path,method){
 const discovery=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/discovery$/.exec(path);
 if(discovery){
   const business=discovery[1];
   return method==='PUT'
     ? ['PUT',['enabled','expected_revision'],
        (db,k,d,ip,t)=>updateDiscoveryConsent(db,t,business,d)]
     : ['GET',[],
        (db,k,d,ip,t)=>discoveryConsent(db,t,business)];
 }
 const cleanup=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/media\/cleanup$/.exec(path);
 if(cleanup&&method==='POST')return ['POST',[],(db,k,d,ip,t)=>cleanupUnreferencedImages(db,t,cleanup[1]),200,1024,cleanup[1]];
 const upload=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/catalogues\/([a-f0-9]{32})\/entries\/([a-f0-9]{32})\/images$/.exec(path);
 if(upload)return ['POST',['expected_revision','alt','base64','thumbnail_base64?'],(db,key,d,ip,t)=>uploadCatalogueImage(db,t,upload[1],upload[2],upload[3],d),201,850000,upload[1]];
 const group=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/catalogues\/([a-f0-9]{32})\/(groups|collection-entries|unlink)$/.exec(path);
 if(group){const [,b,k,action]=group;return action==='groups'?['POST',['kind','name'],(db,key,d,ip,t)=>createGroup(db,t,b,k,d),201]:['POST',['collection_id','entry_id'],(db,key,d,ip,t)=>linkCollection(db,t,b,k,d,action==='unlink')];}
 const entry=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/catalogues\/([a-f0-9]{32})\/entries\/([a-f0-9]{32})$/.exec(path);
 if(entry)return ['PATCH',['name','expected_revision'],(db,key,d,ip,t)=>renameEntry(db,t,entry[1],entry[2],entry[3],d)];
 const qr=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/qr(?:\/([a-f0-9]{32})(\/analytics)?)?$/.exec(path);
 if(qr){const [,b,q,analytics]=qr;if(!q&&method==='POST')return ['POST',['catalogue_id','kind','label','branch_id?','target_id?'],(db,key,d,ip,t)=>createQR(db,t,b,d),201];if(q&&!analytics&&method==='PATCH')return ['PATCH',['status','expected_revision'],(db,key,d,ip,t)=>changeQR(db,t,b,q,d)];return ['GET',[],(db,key,d,ip,t)=>qrView(db,t,b,q??null,!!analytics)];}

 if(path==='/api/v1/pcom/register')return ['POST',[...profileFields,'email','password'],async(db,k,d,ip,t,m,df)=>{const r=await createProfile(db,null,d,ip,true);if(r?.account_id)await sendRegistrationVerification(db,r.account_id,ip,m,df);return r;},201];
 if(path==='/api/v1/pcom/account')return method==='PUT'?['PUT',['account_name','phone'],(db,k,d,ip,t)=>updateAccount(db,t,d)]:['GET',[],(db,k,d,ip,t)=>accountView(db,t)];
 if(path==='/api/v1/pcom/profiles')return method==='POST'?['POST',profileFields,(db,k,d,ip,t)=>createProfile(db,t,d,ip),'created']:['GET',[],async(db,k,d,ip,t)=>annotateProfiles(db,await profileList(db,t))];
 const ops=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/(alerts\/unread|alerts|entitlements)$/.exec(path);
 if(ops){const [,b,kind]=ops;if(kind==='entitlements')return ['GET',[],(db,k,d,ip,t)=>merchantEntitlement(db,t,b)];
  if(kind==='alerts'&&method==='POST')return ['POST',['id'],(db,k,d,ip,t)=>merchantInbox(db,t,b,{mark:true,readId:d.id})];
  return ['GET',[],(db,k,d,ip,t)=>merchantInbox(db,t,b,{unreadOnly:kind==='alerts/unread'})];
 }
 const loca=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/locations\/([a-f0-9]{32})\/(rename|retire)$/.exec(path);
 if(loca&&method==='POST'){const [,b,br,act]=loca;return act==='rename'?['POST',['private_label'],(db,k,d,ip,t)=>renameLocation(db,t,b,br,d)]:['POST',[],(db,k,d,ip,t)=>retireLocation(db,t,b,br)];}
 const p=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/(pcom|pcom\/name|pcom\/locations|pcom\/storefront|overview)$/.exec(path);
 if(p){const [,b,kind]=p;if(kind==='overview')return ['GET',[],(db,k,d,ip,t)=>overview(db,t,b)];
  if(kind==='pcom/name')return ['PUT',['name'],(db,k,d,ip,t)=>renameBusiness(db,t,b,d)];
  if(kind==='pcom')return method==='PUT'?['PUT',['legal_identity','workspace','operating_model','activity','country','expected_revision'],(db,k,d,ip,t)=>changeWorkspace(db,t,b,d)]:['GET',[],(db,k,d,ip,t)=>profileView(db,t,b)];
  if(kind==='pcom/locations')return method==='POST'?['POST',['kind','private_label','timezone'],(db,k,d,ip,t)=>addLocation(db,t,b,d),201]:['GET',[],(db,k,d,ip,t)=>profileLocations(db,t,b)];
  return method==='PUT'?['PUT',['catalogue_id','alias','expected_revision'],(db,k,d,ip,t)=>configureStorefront(db,t,b,d)]:['GET',[],(db,k,d,ip,t)=>storefrontView(db,t,b)];
 }
 const gov=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/(?:pcom\/(publication)(?:\/(reviews))?|catalogues\/([a-f0-9]{32})\/(?:(preview)|entries\/([a-f0-9]{32})\/(state|duplicate|preview)))$/.exec(path);
 if(gov){const [,b,pub,rv,k,cprev,e,act]=gov;
  if(pub&&rv)return method==='POST'?['POST',['kind','request_key','catalogue_id?','requested_activity?'],(db,key,d,ip,t)=>submitReview(db,t,b,d),201]:null;
  if(pub)return method==='GET'?['GET',[],(db,key,d,ip,t)=>publicationStatus(db,t,b)]:null;
  if(cprev)return method==='GET'?['GET',[],(db,key,d,ip,t)=>previewMenu(db,t,b,k)]:null;
  if(act==='preview')return method==='GET'?['GET',[],(db,key,d,ip,t)=>previewMenu(db,t,b,k,e)]:null;
  if(act==='state')return method==='PUT'?['PUT',['state','expected_revision'],(db,key,d,ip,t)=>setEntryState(db,t,b,k,e,d)]:null;
  return method==='POST'?['POST',['expected_revision'],(db,key,d,ip,t)=>duplicateEntry(db,t,b,k,e,d),201]:null;}
 const c=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/catalogues(?:\/([a-f0-9]{32})(?:\/(entries|publish|unpublish|archive)(?:\/([a-f0-9]{32})\/details)?)?)?$/.exec(path);
 if(c){const [,b,k,action,e]=c;
  if(e&&action==='entries')return ['PUT',['expected_revision','details'],(db,key,d,ip,t)=>replaceBaseDetails(db,t,b,k,e,d)];
  if(action==='entries')return ['POST',['name','kind','category_id?'],(db,key,d,ip,t)=>createEntry(db,t,b,k,d),201];
  if(action==='publish')return ['POST',['expected_revision'],(db,key,d,ip,t)=>publishDraft(db,t,b,k,d.expected_revision)];
  if(['unpublish','archive'].includes(action))return ['POST',['expected_revision?'],async(db,key,d,ip,t)=>withdrawCatalogue(db,t,b,k,d.expected_revision??(await readCatalogue(db,t,b,k)).revision,{archive:action==='archive'})];
  if(k&&method==='PATCH')return ['PATCH',['expected_revision','name?','industry?'],(db,key,d,ip,t)=>updateCatalogue(db,t,b,k,d)];
  if(!k&&method==='POST')return ['POST',['name','industry?'],(db,key,d,ip,t)=>createCatalogue(db,t,b,d),201];
  return ['GET',[],(db,key,d,ip,t)=>readCatalogue(db,t,b,k??null)];
 }
 const stock=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/branches\/([a-f0-9]{32})\/inventory(?:\/([a-f0-9]{32})(\/reconcile)?)?$/.exec(path);
 if(stock){const [,b,br,i,reconcile]=stock;
  if(reconcile)return ['POST',['expected_revision','on_hand?','threshold?','reason','schedule?'],(db,key,d,ip,t)=>reconcileStock(db,t,b,br,i,d)];
  if(!i&&method==='POST')return ['POST',['catalogue_id','entry_id','variant_sku?','on_hand?','threshold?','schedule?'],(db,key,d,ip,t)=>initializeStock(db,t,b,br,d),201];
  return ['GET',[],(db,key,d,ip,t)=>stockView(db,t,b,br,i??null)];
 }
 const pub=/^\/api\/v1\/public\/catalogues\/([a-f0-9]{32})$/.exec(path);if(pub)return ['GET',[],db=>publicCatalogue(db,pub[1])];
 return null;
}
function commerceRoute(path,method,origin,environment){
 const brandImg=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/catalogues\/([a-f0-9]{32})\/brand-image$/.exec(path);
 if(brandImg)return ['POST',['expected_revision','role','base64'],(db,k,d,ip,t)=>uploadBrandImage(db,t,brandImg[1],brandImg[2],d),201,850000,brandImg[1]];
 const brand=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/catalogues\/([a-f0-9]{32})\/business-link$/.exec(path);
 if(brand)return ['PUT',['expected_revision','business_link'],(db,k,d,ip,t)=>updateBusinessLinkDesign(db,t,brand[1],brand[2],d),200,20000,brand[1]];

 const printQR=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/qr\/([a-f0-9]{32})\/print$/.exec(path);
 if(printQR)return ['GET',[],(db,k,d,ip,t)=>destinationQR(db,t,printQR[1],printQR[2],origin,environment),200,1024,printQR[1]];
 const insights=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/business-insights$/.exec(path);
 if(insights)return ['GET',[],(db,k,d,ip,t)=>businessLinkInsights(db,t,insights[1]),200,1024,insights[1]];

 const expiryJob=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/branches\/([a-f0-9]{32})\/inventory\/expiry-jobs$/.exec(path);
 if(expiryJob)return ['POST',['limit?'],(db,k,d,ip,t)=>enqueueExpiryJob(db,t,expiryJob[1],expiryJob[2],d.limit??100),202];
 const sweep=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/branches\/([a-f0-9]{32})\/inventory\/sweep$/.exec(path);
 if(sweep)return ['POST',['limit?'],(db,k,d,ip,t)=>expireBranchHolds(db,t,sweep[1],sweep[2],d.limit??100)];
 const holds=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/branches\/([a-f0-9]{32})\/inventory\/([a-f0-9]{32})\/(reservations|expire|history)(?:\/([a-f0-9]{32})\/(release|consume))?$/.exec(path);
 if(holds){const [,b,br,i,kind,rid,action]=holds;
 if(rid&&kind!=='reservations')return null;
 if(rid)return ['POST',[],(db,k,d,ip,t)=>transitionInternal(db,t,b,br,i,rid,action)];
 if(kind==='history')return ['GET',[],(db,k,d,ip,t)=>inventoryHistory(db,t,b,br,i)];
 if(kind==='expire')return ['POST',[],(db,k,d,ip,t)=>expireBranchHolds(db,t,b,br,100,i)];
 return ['POST',['request_key','quantity','ttl_seconds?'],(db,k,d,ip,t)=>reserveInternal(db,t,b,br,i,d)];}

 const financeReconciliation=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/orders\/([a-f0-9]{32})\/reconcile$/.exec(path);
 if(financeReconciliation){
  const [,b,o]=financeReconciliation;
  return ['POST',
   ['currency','external_received_minor','external_refunded_minor'],
   (db,key,d,ip,t)=>reconcileFinance(db,t,b,o,d)];
 }
 const compensate=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/orders\/([a-f0-9]{32})\/compensate$/.exec(path);
 if(compensate)return ['POST',['expected_revision','reason','returned_to_stock?','expected_fulfilment_revision?'],async(db,k,d,ip,t)=>{await compensateAcceptedOrder(db,t,compensate[1],compensate[2],d);return merchantOrders(db,t,compensate[1],compensate[2]);}];
 const privacy=/^\/api\/v1\/(platform|businesses\/([a-f0-9]{32}))\/privacy-cases(?:\/([a-f0-9]{32}))?$/.exec(path);
 if(privacy){const [,area,b,id]=privacy;if(id)return ['POST',b?['expected_revision','state']:['expected_revision','state','reason'],(db,k,d,ip,t)=>privacyCases(db,k,t,b??null,id,d)];
 if(method==='POST'&&b)return ['POST',['kind'],(db,k,d,ip,t)=>privacyCases(db,k,t,b,null,d)];
 return ['GET',[],(db,k,d,ip,t)=>privacyCases(db,k,t,b??null,null)];}
 const draft=/^\/api\/v1\/platform\/policy-drafts(?:\/([a-f0-9]{32})\/reviews)?$/.exec(path);
 if(draft){const id=draft[1];return method==='POST'?['POST',id?['disposition','content_sha256']:['kind','region','content','expected_revision'],(db,k,d,ip,t)=>id?policyReviews(db,k,t,id,d):policyDrafts(db,k,t,d)]:['GET',[],(db,k,d,ip,t)=>id?policyReviews(db,k,t,id):policyDrafts(db,k,t)];}
 const update=/^\/api\/v1\/platform\/incidents\/([a-f0-9]{32})\/updates$/.exec(path);
 if(update)return method==='POST'?['POST',['kind','expected_revision','reason'],(db,k,d,ip,t)=>incidentUpdates(db,k,t,update[1],d)]:['GET',[],(db,k,d,ip,t)=>incidentUpdates(db,k,t,update[1])];
 const page=/^\/api\/v1\/platform\/audit-page\/([0-9]{1,19})$/.exec(path);
 if(page)return ['GET',[],(db,k,d,ip,t)=>auditPage(db,k,t,Number(page[1]))];
 if(path==='/api/v1/platform/capacity')return method==='GET'?['GET',[],(db,k,d,ip,t)=>capacitySnapshot(db,k,t)]:null;
 if(path==='/api/v1/platform/capacity/reconcile')return method==='POST'?['POST',[],(db,k,d,ip,t)=>reconcileCapacity(db,k,t)]:null;
 if(path==='/api/v1/platform/free-onboarding')return method==='PUT'?['PUT',['enabled','listing_limit','orders','requests','expected_revision','reason'],(db,k,d,ip,t)=>setFreeOnboardingPolicy(db,k,t,d)]:['GET',[],(db,k,d,ip,t)=>freeOnboardingPolicy(db,k,t)];
 if(path==='/api/v1/platform/email-delivery')return method==='GET'?['GET',[],(db,k,d,ip,t)=>deliverySummary(db,k,t)]:null;
 if(path==='/api/v1/platform/promotion-media')return method==='POST'?['POST',['kind','alt','base64'],(db,k,d,ip,t)=>uploadPromotionMedia(db,k,t,d),201,2900000]:method==='GET'?['GET',[],(db,k,d,ip,t)=>listPromotionMedia(db,k,t)]:null;
 const promo=/^\/api\/v1\/platform\/promotions(?:\/([a-f0-9]{32})(?:\/(publish|withdraw|archive))?)?$/.exec(path);
 if(promo){const [,id,act]=promo,F=['title','body','button_label','target_path','media_id','poster_id?','position','reason'];
  if(!id)return method==='GET'?['GET',[],(db,k,d,ip,t)=>listPromotions(db,k,t)]:method==='POST'?['POST',F,(db,k,d,ip,t)=>createPromotion(db,k,t,d),201]:null;
  if(act)return method==='POST'?['POST',['expected_revision','reason'],(db,k,d,ip,t)=>transitionPromotion(db,k,t,id,act,d)]:null;
  return method==='PUT'?['PUT',[...F,'expected_revision'],(db,k,d,ip,t)=>editPromotion(db,k,t,id,d)]:method==='GET'?['GET',[],(db,k,d,ip,t)=>readPromotion(db,k,t,id)]:null;}
 const prv=/^\/api\/v1\/platform\/publication-reviews(?:\/([a-f0-9]{32}))?$/.exec(path);
 if(prv){const [,id]=prv;if(!id)return method==='GET'?['GET',[],(db,k,d,ip,t)=>listReviews(db,k,t)]:null;return method==='POST'?['POST',['decision','expected_revision','reason'],(db,k,d,ip,t)=>decideReview(db,k,t,id,d)]:['GET',[],(db,k,d,ip,t)=>readReview(db,k,t,id)];}
 const platform=/^\/api\/v1\/platform\/(overview|controls|businesses|incidents|audit|pcom)(?:\/([a-f0-9]{32}))?$/.exec(path);
 if(platform){const [,kind,target]=platform;const review=['contact_review','identity_review','eligibility_review','publication','orders','appointments','requests','expected_revision','reason'];
 if(kind==='pcom'&&target)return method==='PUT'?['PUT',review,(db,k,d,ip,t)=>changeNamedPlatform(db,k,t,kind,target,d)]:['GET',[],(db,k,d,ip,t)=>readNamedPlatform(db,k,t,kind,target)];
 if(method==='POST'&&((kind==='controls'&&!target)||(kind==='businesses'&&target)||kind==='incidents'))return ['POST',kind==='controls'?['expected_revision','orders_paused','requests_paused','reason']:kind==='businesses'?['state','expected_revision','reason']:target?['expected_revision','reason']:['title','severity','reason'],(db,k,d,ip,t)=>changeNamedPlatform(db,k,t,kind,target??null,d)];
 if(!target&&kind!=='pcom')return ['GET',[],(db,k,d,ip,t)=>readNamedPlatform(db,k,t,kind)];
 return null;}
 const attAnalytics=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/attendance-analytics$/.exec(path);
 // Read-only. POST carries the filter because query strings are rejected globally.
 if(attAnalytics)return ['POST',['from','to','branch_id?','kind?','outcome?'],(db,k,d,ip,t)=>attendanceAnalytics(db,t,attAnalytics[1],d)];
 const resources=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/booking-resources$/.exec(path);
 if(resources)return method==='POST'?['POST',['catalogue_id','branch_id','kind','label'],(db,k,d,ip,t)=>bookingResources(db,t,resources[1],d),201]:['GET',[],(db,k,d,ip,t)=>bookingResources(db,t,resources[1])];
 const service=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/services\/([a-f0-9]{32})(\/walkins)?$/.exec(path);
 if(service){const [,b,r,q]=service;if(q)return method==='POST'?['POST',['action','id?','expected_revision?'],(db,k,d,ip,t)=>serviceQueue(db,t,b,r,d)]:['GET',[],(db,k,d,ip,t)=>serviceQueue(db,t,b,r)];
  return method==='PUT'?['PUT',['entry_id','timezone','mode','duration','buffer_before','buffer_after','windows','closed_dates','expected_revision'],(db,k,d,ip,t)=>serviceRule(db,t,b,r,d)]:['GET',[],(db,k,d,ip,t)=>serviceRule(db,t,b,r)];}
 const alert=/^\/api\/v1\/public\/requests\/([a-f0-9]{32})\/alerts$/.exec(path);
 if(alert)return ['GET',[],(db,k,d,ip,t)=>requestAlerts(db,t,alert[1])];
 const config=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/catalogues\/([a-f0-9]{32})\/(ordering|request-modes)$/.exec(path);
 if(config){const [,b,c,kind]=config;return method==='PUT'?['PUT',kind==='ordering'?['enabled']:['kind','enabled'],(db,k,d,ip,t)=>catalogueSettings(db,t,b,c,kind,d)]:['GET',[],(db,k,d,ip,t)=>catalogueSettings(db,t,b,c,kind)];}
 const reqPublic=/^\/api\/v1\/public\/commerce\/store\/([a-f0-9]{32})\/requests$/.exec(path);
 if(reqPublic)return method==='GET'?['GET',[],db=>discoverStoreRequests(db,reqPublic[1])]:['POST',['kind','version','branch_id','details','request_token'],(db,k,d,ip)=>submitRequestHttp(db,reqPublic[1],d,ip),'created'];
 const msgGuest=/^\/api\/v1\/public\/requests\/([a-f0-9]{32})\/messages$/.exec(path);
 if(msgGuest)return method==='POST'?['POST',['body','message_key'],(db,k,d,ip,t)=>guestPostMessage(db,msgGuest[1],t,d,ip)]:['GET',[],(db,k,d,ip,t)=>guestMessages(db,msgGuest[1],t)];
 const msgMerchant=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/commercial-requests\/([a-f0-9]{32})\/messages$/.exec(path);
 if(msgMerchant)return method==='POST'?['POST',['body','message_key'],(db,k,d,ip,t)=>merchantPostMessage(db,t,msgMerchant[1],msgMerchant[2],d)]:['GET',[],(db,k,d,ip,t)=>merchantMessages(db,t,msgMerchant[1],msgMerchant[2])];
 const optionsRoute=/^\/api\/v1\/public\/requests\/([a-f0-9]{32})\/conversion\/checkout-options$/.exec(path);
 if(optionsRoute)return ['GET',[],(db,k,d,ip,t)=>checkoutOptions(db,optionsRoute[1],t,ip)];
 // MVP-FINAL-01..04 trust, cases, receipts, announcements
 if(path==='/api/v1/public/followers')return ['POST',['business_id','key'],(db,k,d,ip)=>FOL.followBusiness(db,d,ip),201];
 if(path==='/api/v1/public/followers/status')return ['POST',['business_id','key'],(db,k,d,ip)=>FOL.followStatus(db,d,ip),200];
 if(path==='/api/v1/public/followers/renew')return ['POST',['business_id','key','expected_created_at'],(db,k,d,ip)=>FOL.renewFollow(db,d,ip),200];
 if(path==='/api/v1/public/followers/remove')return ['POST',['business_id','key'],(db,k,d,ip)=>FOL.unfollowBusiness(db,d,ip),200];
 if(path==='/api/v1/public/reports')return ['POST',['business_id','entry_id?','reason','detail?'],(db,k,d,ip)=>TS.submitReport(db,d,ip),201];
 if(path==='/api/v1/public/disputes')return ['POST',['kind','subject_id','reason','detail','tracking_key'],(db,k,d,ip)=>TS.openDispute(db,d,ip),201];
 const gCase=/^\/api\/v1\/public\/disputes\/([a-f0-9]{32})$/.exec(path);
 if(gCase)return method==='POST'?['POST',['action','body?','expected_revision'],(db,k,d,ip,t)=>TS.guestDisputeAct(db,t,gCase[1],d,ip)]:['GET',[],(db,k,d,ip,t)=>TS.guestDispute(db,t,gCase[1])];
 const rcpt=/^\/api\/v1\/public\/orders\/([a-f0-9]{32})\/receipt$/.exec(path);
 if(rcpt)return ['GET',[],(db,k,d,ip,t)=>TS.orderReceipt(db,t,rcpt[1])];
 if(path==='/api/v1/public/announcements')return ['GET',[],(db)=>TS.publicAnnouncements(db)];
 const mAnn=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/announcements$/.exec(path);
 if(mAnn)return ['GET',[],(db,k,d,ip,t)=>TS.merchantAnnouncements(db,t,mAnn[1])];
 const mHours=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/hours$/.exec(path);
 if(mHours)return method==='PUT'?['PUT',['expected_revision','days'],(db,k,d,ip,t)=>TS.putHours(db,t,mHours[1],d)]:['GET',[],(db,k,d,ip,t)=>TS.getHours(db,t,mHours[1])];
 const mDis=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/disputes(?:\/([a-f0-9]{32}))?(\/respond)?$/.exec(path);
 if(mDis)return mDis[3]?(method==='POST'?['POST',['body','expected_revision'],(db,k,d,ip,t)=>TS.respondDispute(db,t,mDis[1],mDis[2],d)]:null):['GET',[],(db,k,d,ip,t)=>TS.merchantDisputes(db,t,mDis[1],mDis[2]??null)];
 if(path==='/api/v1/platform/trust-overview')return ['GET',[],(db,k,d,ip,t)=>TS.trustOverview(db,k,t)];
 if(path==='/api/v1/platform/trust-businesses')return ['GET',[],(db,k,d,ip,t)=>TS.adminBusinesses(db,k,t)];
 const aRep=/^\/api\/v1\/platform\/reports(?:\/([a-f0-9]{32}))?$/.exec(path);
 if(aRep)return aRep[1]?(method==='POST'?['POST',['decision','expected_revision','reason'],(db,k,d,ip,t)=>TS.decideReport(db,k,t,aRep[1],d)]:null):['GET',[],(db,k,d,ip,t)=>TS.listReports(db,k,t)];
 const aVer=/^\/api\/v1\/platform\/verification\/([a-f0-9]{32})$/.exec(path);
 if(aVer)return method==='POST'?['POST',['status','expected_revision','reason'],(db,k,d,ip,t)=>TS.setVerification(db,k,t,aVer[1],d)]:null;
 const aDis=/^\/api\/v1\/platform\/disputes(?:\/([a-f0-9]{32}))?$/.exec(path);
 if(aDis)return aDis[1]&&method==='POST'?['POST',['action','body','expected_revision'],(db,k,d,ip,t)=>TS.adminDisputeAct(db,k,t,aDis[1],d)]:['GET',[],(db,k,d,ip,t)=>TS.adminDisputes(db,k,t,aDis[1]??null)];
 const aAnn=/^\/api\/v1\/platform\/announcements(?:\/([a-f0-9]{32}))?$/.exec(path);
 if(aAnn)return aAnn[1]?(method==='POST'?['POST',['action','expected_revision'],(db,k,d,ip,t)=>TS.changeAnnouncement(db,k,t,aAnn[1],d)]:null):method==='POST'?['POST',['audience','title','body'],(db,k,d,ip,t)=>TS.createAnnouncement(db,k,t,d),201]:['GET',[],(db,k,d,ip,t)=>TS.listAnnouncements(db,k,t)];
 const contactCfg=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/contact$/.exec(path);
 if(contactCfg)return method==='PUT'?['PUT',['expected_revision','whatsapp','show_whatsapp','address','latitude_e6','longitude_e6','show_location'],(db,k,d,ip,t)=>putContact(db,t,contactCfg[1],d)]:['GET',[],(db,k,d,ip,t)=>getContact(db,t,contactCfg[1])];
 const profileDet=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/profile-details$/.exec(path);
 if(profileDet)return method==='PUT'?['PUT',['expected_revision','description','accent','map_link'],(db,k,d,ip,t)=>putProfileDetails(db,t,profileDet[1],d)]:['GET',[],(db,k,d,ip,t)=>getProfileDetails(db,t,profileDet[1])];
 const ordLimit=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/order-limit$/.exec(path);
 if(ordLimit)return method==='PUT'?['PUT',['open_limit','expected_revision'],(db,k,d,ip,t)=>putOrderLimit(db,t,ordLimit[1],d)]:['GET',[],(db,k,d,ip,t)=>getOrderLimit(db,t,ordLimit[1])];
 const catOrder=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/catalogue-order$/.exec(path);
 if(catOrder)return method==='PUT'?['PUT',['order'],(db,k,d,ip,t)=>putCatalogueOrder(db,t,catOrder[1],d)]:['GET',[],(db,k,d,ip,t)=>getCatalogueOrder(db,t,catOrder[1])];
 const decNotices=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/notices$/.exec(path);
 if(decNotices)return method==='POST'?['POST',['id'],(db,k,d,ip,t)=>markNoticeRead(db,t,decNotices[1],d)]:['GET',[],(db,k,d,ip,t)=>listNotices(db,t,decNotices[1])];
 const ordPref=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/ordering-preference$/.exec(path);
 if(ordPref)return method==='PUT'?['PUT',['expected_revision','wants_orders'],(db,k,d,ip,t)=>putOrderingPreference(db,t,ordPref[1],d)]:['GET',[],(db,k,d,ip,t)=>getOrderingPreference(db,t,ordPref[1])];
 const storeLinks=/^\/api\/v1\/public\/stores\/([a-f0-9]{32})\/contact-links$/.exec(path);
 if(storeLinks)return ['POST',['topic','item_id?'],(db,k,d,ip)=>publicLinks(db,storeLinks[1],d,ip)];
 const orderLinks=/^\/api\/v1\/public\/orders\/([a-f0-9]{32})\/contact-links$/.exec(path);
 if(orderLinks)return ['POST',['topic'],(db,k,d,ip,t)=>guestOrderLinks(db,orderLinks[1],t,d,ip)];
 const orderLoc=/^\/api\/v1\/public\/orders\/([a-f0-9]{32})\/delivery-location$/.exec(path);
 if(orderLoc)return method==='POST'?['POST',['consent','latitude_e6','longitude_e6','accuracy_m?'],(db,k,d,ip,t)=>shareDeliveryLocation(db,orderLoc[1],t,d,ip)]:['GET',[],(db,k,d,ip,t)=>guestDeliveryLocationStatus(db,orderLoc[1],t)];
 const merchantLinks=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/orders\/([a-f0-9]{32})\/contact-links$/.exec(path);
 if(merchantLinks)return ['POST',[],(db,k,d,ip,t)=>merchantOrderLinks(db,t,merchantLinks[1],merchantLinks[2])];
 const reqCheckout=/^\/api\/v1\/public\/requests\/([a-f0-9]{32})\/conversion\/checkout$/.exec(path);
 if(reqCheckout&&method==='POST')return ['POST',['mode','zone_code?','expected_revision?','consent?','customer_name?','customer_phone?','delivery_destination?'],(db,k,d,ip,t)=>quoteCheckout(db,reqCheckout[1],t,d,ip)];
 const reqGuest=/^\/api\/v1\/public\/requests\/([a-f0-9]{32})(\/conversion)?$/.exec(path);
 if(reqGuest){const [,id,conversion]=reqGuest;if(conversion)return method==='GET'?['GET',[],(db,k,d,ip,t)=>previewRequestHttp(db,t,id)]:['POST',['expected_revision','amount_minor','currency'],(db,k,d,ip,t)=>authorizeRequestHttp(db,t,id,d)];
 return method==='POST'?['POST',['action','expected_revision','starts_at?','ends_at?','replacement_token?','amount_minor?','currency?','terms?'],(db,k,d,ip,t)=>guestRequestAction(db,t,id,d)]:['GET',[],(db,k,d,ip,t)=>requestView(db,t,null,id)];}
 const reqMerchant=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/commercial-requests(?:\/([a-f0-9]{32})(\/convert)?)?$/.exec(path);
 if(reqMerchant){const [,b,id,conversion]=reqMerchant;if(conversion)return ['POST',['expected_revision'],(db,k,d,ip,t)=>convertRequestHttp(db,t,b,id,d)];
 return id&&method==='POST'?['POST',['action','expected_revision','offer?','ttl_seconds?','outcome?','reason?'],(db,k,d,ip,t)=>merchantRequestAction(db,t,b,id,d)]:['GET',[],(db,k,d,ip,t)=>requestView(db,t,b,id??null)];}
 const author=authoringRoute(path,method);if(author)return author;
 const pc=/^\/api\/v1\/public\/pcom\/storefront\/([a-f0-9]{32})\/(quote|orders|recover)$/.exec(path);
 if(pc){const [,b,action]=pc;return action==='quote'?['POST',['version','lines','mode','zone_code?'],(db,k,d,ip)=>estimatePersonalCheckout(db,b,d,ip)]:action==='recover'?['POST',[],(db,k,d,ip,t)=>recoverPersonalCheckout(db,b,t,ip)]:['POST',['version','lines','mode','request_token','consent','customer_name','customer_phone','delivery_destination','zone_code?'],(db,k,d,ip)=>submitPersonalCheckout(db,b,d,ip),'created'];}
 const tq=/^\/api\/v1\/public\/pcom\/q\/([a-f0-9]{32})\/(quote|orders|recover)$/.exec(path);
 if(tq){const [,q,action]=tq;return action==='quote'?['POST',['version','lines','mode'],(db,k,d,ip)=>estimateTableOrder(db,q,d,ip)]:action==='recover'?['POST',[],(db,k,d,ip,t)=>recoverTableOrder(db,q,t,ip)]:['POST',['version','lines','mode','request_token','consent','customer_name','customer_phone','delivery_destination'],(db,k,d,ip)=>submitTableOrder(db,q,d,ip),'created'];}
 const settings=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/checkout$/.exec(path);
 if(settings)return method==='PUT'?['PUT',['collection','delivery','expected_revision','delivery_fee_minor?','delivery_currency?','delivery_zones?'],(db,k,d,ip,t)=>configureCheckout(db,t,settings[1],d)]:['GET',[],(db,k,d,ip,t)=>merchantCheckoutSettings(db,t,settings[1])];
 const privateOrder=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/orders\/([a-f0-9]{32})\/(finance|pcom-checkout)$/.exec(path);
 if(privateOrder){const [,b,o,kind]=privateOrder;
  if(kind==='finance')return method==='POST'?['POST',['action','amount_minor?','currency?','request_key?','mode?','expected_revision?'],(db,k,d,ip,t)=>changeFinance(db,t,b,o,d)]:['GET',[],(db,k,d,ip,t)=>financeView(db,t,b,o)];
  return method==='POST'?['POST',['state','expected_revision','reason_code?','zone_destination_verified?'],(db,k,d,ip,t)=>changeCheckoutProgress(db,t,b,o,d)]:['GET',[],(db,k,d,ip,t)=>checkoutView(db,t,b,o)];
 }
 const guestDetail=/^\/api\/v1\/public\/orders\/([a-f0-9]{32})\/(finance|pcom-checkout)$/.exec(path);
 if(guestDetail)return ['GET',[],(db,k,d,ip,t)=>(guestDetail[2]==='finance'?financeView:checkoutView)(db,t,null,guestDetail[1])];
 const merchant=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/orders(?:\/([a-f0-9]{32})(\/transition)?)?$/.exec(path);
 if(merchant){const [,b,o,transition]=merchant;return transition?['POST',['state','expected_revision','branch_id?'],(db,k,d,ip,t)=>transitionMerchantOrder(db,t,b,o,d)]:['GET',[],(db,k,d,ip,t)=>merchantOrders(db,t,b,o??null)];}
 // R02K: account-free order notifications. Every route needs the order's private tracking key; channels are disabled unless a provider adapter is injected.
 if(path==='/api/v1/public/notifications/config'&&method==='GET')return ['GET',[],(db,k,d,ip,t,m,df,r,nf)=>({push:nf?.push?.mode==='provider'&&nf.push.publicKey?{public_key:nf.push.publicKey}:null})];
 const notify=/^\/api\/v1\/public\/orders\/([a-f0-9]{32})\/notifications(\/verify|\/revoke)?$/.exec(path);
 if(notify){const [,o,act]=notify;
  if(act==='/verify')return method==='POST'?['POST',['channel','code'],(db,k,d,ip,t)=>notifyVerify(db,t,o,d)]:null;
  if(act==='/revoke')return method==='POST'?['POST',['channel'],(db,k,d,ip,t)=>notifyRevoke(db,t,o,d)]:null;
  return method==='POST'?['POST',['channel','destination','consent'],(db,k,d,ip,t,m,df,r,nf)=>notifySubscribe(db,t,o,d,nf),201]:['GET',[],(db,k,d,ip,t,m,df,r,nf)=>listSubscriptions(db,t,o,nf)];}
 const merchantNotify=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/notifications\/summary$/.exec(path);
 if(merchantNotify&&method==='GET')return ['GET',[],(db,k,d,ip,t)=>merchantNotificationSummary(db,t,merchantNotify[1])];
 const guest=/^\/api\/v1\/public\/orders\/([a-f0-9]{32})(\/cancel|\/alerts)?$/.exec(path);
 if(guest){const [,o,action]=guest;return action==='/cancel'?['POST',['expected_revision'],(db,k,d,ip,t)=>cancelGuestOrder(db,t,o,d.expected_revision)]:['GET',[],(db,k,d,ip,t)=>action==='/alerts'?guestOrderAlerts(db,t,o):guestOrder(db,t,o)];}
 const store=/^\/api\/v1\/public\/commerce\/store\/([a-f0-9]{32})\/(quote|orders)$/.exec(path);
 if(store){const [,c,action]=store;return action==='quote'?['POST',['version','lines'],(db,k,d)=>estimateStoreOrder(db,c,d)]:['POST',['version','lines','request_token'],(db,k,d,ip)=>submitStoreOrder(db,c,d,ip),'created'];}
 return null;
}

// Audit hook (NEW-TDC-07-R01): is an API path/method served natively by the Worker route table? Read-only; no database access.
export function workerApiRouteKnown(path,method){return path==='/api/v1/health'||(path==='/api/v1/public/promotions'&&method==='GET')||Object.hasOwn(institutional,path)||Object.hasOwn(merchantAuth,path)||(method==='POST'&&/^\/api\/v1\/public\/requests\/[a-f0-9]{32}\/conversion\/(revoke|checkout)$/.test(path))||!!commerceRoute(path,method);}
const institutional={
 '/api/v1/institutional/enrollment/confirm':['POST',['enrollment','password'],(db,k,d,ip)=>confirmInstitutionalEnrollment(db,d.enrollment,d.password,ip)],
 '/api/v1/institutional/mfa/start':['POST',['email','password','authorization'],(db,k,d,ip)=>startInstitutionalFactor(db,k,d.email,d.password,d.authorization,ip)],
 '/api/v1/institutional/mfa/confirm':['POST',['email','password','confirmation','code'],(db,k,d,ip)=>confirmInstitutionalFactor(db,k,d.email,d.password,d.confirmation,d.code,ip)],
 '/api/v1/institutional/login':['POST',['email','password','code'],(db,k,d,ip)=>loginInstitutional(db,k,d.email,d.password,d.code,ip)],
 '/api/v1/institutional/session':['GET',[],(db,k,d,ip,t)=>institutionalSessionStatus(db,k,t)],
 '/api/v1/institutional/logout':['POST',[],(db,k,d,ip,t)=>logoutInstitutional(db,k,t)],
 '/api/v1/institutional/status':['GET',[],(db)=>institutionalPublicStatus(db)],
 '/api/v1/institutional/authority/activate':['POST',[],(db,k,d,ip,t)=>activateNamedAuthority(db,k,t)],
 '/api/v1/institutional/owner/administrators':['GET',[],(db,k,d,ip,t)=>listOwnerAdministrators(db,k,t)],
 '/api/v1/institutional/owner/administrators/change':['POST',['action','account_id?','expected_revision?','email?','label?','role?','reason','password','code'],(db,k,d,ip,t)=>changeOwnerAdministrator(db,k,t,d,ip)]
};
// Explicitly inject trusted origin at transport boundary. Never trust request headers for IP.
export function createD1Core({db,custody,environment,origin,loadAsset,loadMedia=null,purgeReplicas=null,authorizeStaging=null,mailer=disabledMailer,defer=null,mfaRing=null,notifier=disabledNotifier(),capacity=null}){
 bindCapacity(db,capacity??parseCapacity({}));
 const restricted=environment==='restricted-staging'||environment==='restricted-production';
 const publicProduction=environment==='public-production';
 if(!['test','restricted-staging','restricted-production','public-production'].includes(environment)||(environment==='test'&&authorizeStaging!==null)||((restricted||publicProduction)&&typeof authorizeStaging!=='function')||typeof db?.prepare!=='function'||typeof db?.batch!=='function'||!(custody instanceof Uint8Array)||custody.length!==32||typeof origin!=='function'||typeof loadAsset!=='function'||(loadMedia!==null&&typeof loadMedia!=='function'))throw Error('isolated_test_composition_required');
 return async req=>{
  try{
    const url=new URL(req.url);
    let stagingOrigin=null;
    if(restricted||publicProduction){
      stagingOrigin=await authorizeStaging(req);
      const valid=typeof stagingOrigin==='string'&&(restricted?/^access:[a-f0-9]{64}$/:/^public:[a-f0-9]{64}$/).test(stagingOrigin);
      if(!valid)return reply(403,{error:restricted?'staging_access_denied':'public_origin_denied'});
    }else if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))return reply(403,{error:'institutional_unavailable'});
    if(!await db.prepare("SELECT 1 AS ok WHERE "+GUARD).first())return reply(503,{error:'storage_unavailable'});
    const token=(req.headers.get('authorization')||'').startsWith('Bearer ')?req.headers.get('authorization').slice(7):'';
    const ip=stagingOrigin??origin(req);if(typeof ip!=='string'||!ip||ip.length>128)return reply(403,{error:'invalid_origin'});
    // Normalize authenticated staging browser navigation only. Never forward
    // query values or interpret them as credentials, and keep API/mutation
    // query rejection and the local rehearsal contract unchanged.
    if((restricted||publicProduction)&&['GET','HEAD'].includes(req.method)){
      if(url.pathname==='/')return new Response(null,{status:303,headers:{...headers,Location:publicProduction?'/discover':'/merchant/personal'}});
      if(url.search&&Object.hasOwn(assets,url.pathname)&&assets[url.pathname][1]==='text/html; charset=utf-8')
        return new Response(null,{status:303,headers:{...headers,Location:url.pathname}});
    }
    if(url.pathname==='/api/v1/public/discovery'){
      if(req.method!=='GET')
        return reply(405,{error:'method_not_allowed'},{Allow:'GET'});
      if(url.search.length>1501)
        return reply(400,{error:'invalid_discovery_filter'});
      return reply(200,await searchDiscovery(db,url.searchParams));
    }

    if(url.search)return reply(400,{error:'invalid_request'});
    if(url.pathname==='/api/v1/public/promotions'){
      if(req.method!=='GET')return reply(405,{error:'method_not_allowed'},{Allow:'GET'});
      return reply(200,await publicPromotions(db));
    }
    // Owner delegation is deliberately unavailable in both production modes.
    if(url.pathname.startsWith('/api/v1/institutional/owner/')&&!['test','restricted-staging'].includes(environment))return reply(404,{error:'not_found'});

    if(url.pathname==='/api/v1/auth/session/resume'){
      if(req.method!=='POST')return reply(405,{error:'method_not_allowed'},{Allow:'POST'});
      // Non-simple header: a cross-site form or image cannot send it, and SameSite=Strict withholds the cookie cross-site.
      if(req.headers.get('x-tcdc-resume')!=='1')return reply(400,{error:'invalid_request'});
      // Anonymous page loads call this on every start: answer 200 with no token instead of an error status (no 401 noise).
      try{const ck=readCookie(req,url);await touchSession(db,ck);return reply(200,await resumeSession(db,ck));}catch(e){if(e?.message==='authentication_required')return reply(200,{resumed:false});throw e;}
    }

    if(url.pathname==='/api/v1/institutional/session/resume'){
      if(req.method!=='POST')return reply(405,{error:'method_not_allowed'},{Allow:'POST'});
      if(req.headers.get('x-tcdc-resume')!=='1')return reply(400,{error:'invalid_request'});
      const ck=readAdminCookie(req,url);
      try{await institutionalSessionStatus(db,custody,ck);return reply(200,{resumed:true,access_token:ck});}catch(e){if(e?.message==='platform_authentication_required')return reply(200,{resumed:false});throw e;}
    }

    const storefrontQR=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/pcom\/storefront\/qr$/.exec(url.pathname);

    if(storefrontQR){
      if(req.method!=='GET')
        return reply(405,{error:'method_not_allowed'},{Allow:'GET'});

      const svg=await downloadStorefrontQR(
        db,token,storefrontQR[1],url.origin,environment
      );

      return new Response(svg,{
        status:200,
        headers:{
          ...headers,
          'Content-Type':'image/svg+xml; charset=utf-8',
          'Content-Disposition':'attachment; filename="tentaship-storefront.svg"',
          'Content-Security-Policy':"default-src 'none'; sandbox"
        }
      });
    }
    const media=/^\/media\/([a-f0-9]{32})$/.exec(url.pathname),privateMedia=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/images\/([a-f0-9]{32})$/.exec(url.pathname);
    if(loadMedia&&(media||privateMedia)){
      if(!['GET','HEAD'].includes(req.method))return reply(405,{error:'method_not_allowed'},{Allow:'GET, HEAD'});
      const data=await loadMedia(privateMedia?privateMedia[2]:media[1],privateMedia?privateMedia[1]:null,token);
      return new Response(req.method==='HEAD'?null:data,{status:200,headers:{...headers,'Content-Type':imageMime(data instanceof Uint8Array?data:new Uint8Array(data)),'Content-Security-Policy':"default-src 'none'; sandbox"}});
    }
    // TCDC-PROMO-P3: promotion media. Public bytes only while a published promotion uses the object; the operator preview needs a named-MFA session.
    const promoPublic=/^\/promo-media\/([a-f0-9]{32})$/.exec(url.pathname),promoPreview=/^\/api\/v1\/platform\/promotion-media\/([a-f0-9]{32})$/.exec(url.pathname);
    if(promoPublic||promoPreview){
      if(!['GET','HEAD'].includes(req.method))return reply(405,{error:'method_not_allowed'},{Allow:'GET, HEAD'});
      const scope=promoPreview?await promoScope(db,custody,token,'pcom.write'):null;
      const m=await readPromotionMedia(db,(promoPublic??promoPreview)[1],scope);
      return mediaResponse(req,m,promoPreview?headers:{...headers,'Cache-Control':'public, max-age=60'});
    }
    if(Object.hasOwn(assets,url.pathname)){
      if(!['GET','HEAD'].includes(req.method))return reply(405,{error:'method_not_allowed'},{Allow:'GET, HEAD'});
      const [file,type]=assets[url.pathname];
      const content=await loadAsset(file);
      return new Response(req.method==='HEAD'?null:content,{status:200,headers:{...headers,'Content-Type':type,'Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"+(file==='pcom-identity.html'?"; img-src 'self' blob:":file==='platform.html'?"; img-src 'self' blob:; media-src 'self' blob:":'')}});
    }
    const requestPage=/^\/requests\/store\/([a-f0-9]{32})$/.exec(url.pathname);
    if(requestPage){
      if(!['GET','HEAD'].includes(req.method))return reply(405,{error:'method_not_allowed'},{Allow:'GET, HEAD'});
      await discoverStoreRequests(db,requestPage[1]);
      const html=await loadAsset('requests.html');
      return new Response(req.method==='HEAD'?null:html,{status:200,headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"}});
    }
    // R02C: basket and checkout are separate pages (same data and element ids; the view only selects which panels are shown).
    const commerce=/^\/commerce\/store\/([a-f0-9]{32})(?:\/(basket|checkout))?$/.exec(url.pathname),checkout=/^\/shop\/([a-f0-9]{32})\/(basket|checkout)$/.exec(url.pathname),tablePage=/^\/q\/([a-f0-9]{32})\/(basket|checkout)$/.exec(url.pathname);
    if(commerce||checkout||tablePage){
      if(!['GET','HEAD'].includes(req.method))return reply(405,{error:'method_not_allowed'},{Allow:'GET, HEAD'});
      const html=await renderCommerce(db,tablePage?'table':checkout?'shop':'store',(tablePage||checkout||commerce)[1],(tablePage||checkout||commerce)[2]??'browse');
      return new Response(req.method==='HEAD'?null:html,{status:200,headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"}});
    }
    const page=/^\/(store|shop|q)\/([a-f0-9]{32})(?:\/item\/([a-f0-9]{32}))?$/.exec(url.pathname);
    const alias=/^\/[sb]\/([a-z0-9][a-z0-9-]{1,38}[a-z0-9])$/.exec(url.pathname);
    if(page||alias){
      if(!['GET','HEAD'].includes(req.method))return reply(405,{error:'method_not_allowed'},{Allow:'GET, HEAD'});
      if(alias){const b=await resolveAlias(db,alias[1]);return new Response(null,{status:302,headers:{...headers,Location:'/shop/'+b}});}
      const [,kind,id,item]=page;if(kind!=='shop'&&item)return reply(404,{error:'not_found'});
      const snap=kind==='q'?await resolveQR(db,id,req.method==='GET'):kind==='shop'?await publicPersonalCatalogue(db,id):await publicCatalogue(db,id);
      const entries=item?snap.entries.filter(e=>e.id===item):snap.entries;if(item&&!entries.length)return reply(404,{error:'not_found'});
      const businessName=(await db.prepare("SELECT b.name FROM catalogues c JOIN businesses b ON b.id=c.business_id WHERE c.id=?").bind(snap.id).first())?.name??null;
      const bizId=(await db.prepare("SELECT business_id FROM catalogues WHERE id=?").bind(snap.id).first())?.business_id;
      const trust=bizId?{...(await TS.publicTrust(db,bizId)),business_id:bizId}:null;
      const tableBasket=kind==='q'&&snap.qr_kind==='table'&&await orderingOpen(db,snap,'table',id)?{endpoint:'/api/v1/public/pcom/q/'+id+'/quote',href:'/q/'+id+'/basket'}:null;
      const basket=tableBasket??(kind!=='q'&&await orderingOpen(db,snap,kind,id)?(kind==='shop'?{endpoint:'/api/v1/public/pcom/storefront/'+id+'/quote',href:'/shop/'+id+'/basket'}:{endpoint:'/api/v1/public/commerce/store/'+snap.id+'/quote',href:'/commerce/store/'+snap.id+'/basket'}):null);
      let qrLink=null;
      if(kind==='q'){
        const binding=await db.prepare("SELECT business_id FROM pcom_storefronts WHERE catalogue_id=? AND business_id=?").bind(snap.id,bizId).first();
        qrLink=binding?'/shop/'+bizId+(snap.qr_kind==='product'&&entries.length===1?'/item/'+entries[0].id:''):'/store/'+snap.id;
      }
      const html=renderMenuPage({snap:{...snap,entries},kind,id,item,businessName,contact:await publicContact(db,snap.id),profile:await publicProfile(db,snap.id),trust,basket,qrLink});
      return new Response(req.method==='HEAD'?null:html,{status:200,headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"}});
    }
    if(url.pathname==='/api/v1/health'){if(!['GET','HEAD'].includes(req.method))return reply(405,{error:'method_not_allowed'},{Allow:'GET, HEAD'});return reply(200,{service:'TCDC',status:'ok'});}
    const match=/^\/api\/v1\/public\/requests\/([a-f0-9]{32})\/conversion\/revoke$/.exec(url.pathname);
    const route=Object.hasOwn(institutional,url.pathname)?institutional[url.pathname]:match?['POST',['expected_revision'],(db,k,d,ip,t)=>revokeConversionConsent(db,match[1],t,d.expected_revision)]:Object.hasOwn(merchantAuth,url.pathname)?merchantAuth[url.pathname]:commerceRoute(url.pathname,req.method,url.origin,environment);
    if(!route)return reply(404,{error:'not_found'});
    if(req.method!==route[0])return reply(405,{error:'method_not_allowed'},{Allow:route[0]});
    if(route[5]){const h=await hashToken(token);if(!await db.prepare(AUTH).bind(route[5],h).first())return reply(404,{error:'not_found'});}
    if(token){try{await touchSession(db,token);}catch{/* activity bookkeeping must never fail the request */}}
    // TCDC-EMAIL-01-R01: where email delivery is configured, an account must confirm its address before any business or profile route works.
    // Account, sign-in, verification, recovery and MFA routes stay open so the holder can finish verification (resend, correct, confirm).
    if(token&&verificationRequired(mailer)&&/^\/api\/v1\/(businesses\/|pcom\/profiles$)/.test(url.pathname)){
      const own=await db.prepare('SELECT v.user_id IS NULL AS unverified FROM sessions s LEFT JOIN account_verifications v ON v.user_id=s.user_id WHERE s.token_hash=? AND s.expires_at>unixepoch()').bind(await hashToken(token)).first();
      if(own&&own.unverified===1)return reply(403,{error:'email_verification_required',message:'Confirm your email address to continue. Check your inbox, or request a new link.'});
    }
    // TCDC-EMAIL-01-R02: account creation and business creation are separate operations wherever email verification is required. The combined
    // register-and-create route would let a business exist before its owner's address is confirmed, so it is refused there; use auth/register,
    // confirm the address, then create the first business with an authenticated session.
    if(verificationRequired(mailer)&&url.pathname==='/api/v1/pcom/register')return reply(409,{error:'registration_sequence_required',message:'Create your account first, confirm your email address, then set up your business.'});
    // Two-step verification comes before the first business in that sequence: the account becomes an owner the moment the business exists.
    if(token&&req.method==='POST'&&url.pathname==='/api/v1/pcom/profiles'&&verificationRequired(mailer)){
      const mf=await db.prepare("SELECT (SELECT enforce_privileged FROM merchant_mfa_policy WHERE id=1) AS enf, EXISTS(SELECT 1 FROM merchant_mfa_factors f WHERE f.user_id=s.user_id AND f.state='confirmed') AS has FROM sessions s WHERE s.token_hash=? AND s.expires_at>unixepoch()").bind(await hashToken(token)).first();
      if(mf&&mf.enf===1&&mf.has===0)return reply(403,{error:'mfa_enrolment_required',message:'Set up two-step verification before creating a business.'});
    }
    if(url.pathname==='/api/v1/auth/sessions/revoke-all'||/^\/api\/v1\/businesses\/[a-f0-9]{32}\/pcom\/locations\/[a-f0-9]{32}\/retire$/.test(url.pathname))await requireRecentAuth(db,token);
    const d=route[1].length?await body(req,route[1],route[4]):{};
    const result=await route[2](db,custody,d,ip,token,mailer,defer,mfaRing??custody,notifier);
    // R02K: a committed merchant order change already has its outbox rows (trigger); send best effort after the response, never blocking or failing the action.
    if(defer&&req.method==='POST'&&/^\/api\/v1\/businesses\/[a-f0-9]{32}\/orders\//.test(url.pathname)){try{defer(dispatchDue(db,notifier,{limit:10}).catch(()=>{}));}catch{/* best effort */}}
    if(result&&Array.isArray(result.purge)){const m=/^\/api\/v1\/businesses\/([a-f0-9]{32})\/media\/cleanup$/.exec(url.pathname);result.replicas_purged=m&&purgeReplicas?await purgeReplicas(m[1],result.purge,result.purge_keys||[]):0;delete result.purge;delete result.purge_keys;}
    const extra={};
    if(url.pathname==='/api/v1/auth/login'&&result?.access_token&&!result.scope)extra['Set-Cookie']=sessionCookie(url,result.access_token,28800);
    else if(['/api/v1/auth/logout','/api/v1/auth/sessions/revoke-all','/api/v1/auth/password'].includes(url.pathname))extra['Set-Cookie']=sessionCookie(url,'',0);
    if(url.pathname==='/api/v1/institutional/login'&&result?.access_token)extra['Set-Cookie']=adminCookie(url,result.access_token,ADMIN_SESSION_SECONDS);
    else if(url.pathname==='/api/v1/institutional/logout')extra['Set-Cookie']=adminCookie(url,'',0);
    return reply(route[3]==='created'?(result.created?201:200):route[3]??200,result,extra);
  }catch(e){
    if(e instanceof HttpFault)return reply(e.status,{error:e.message});
    const code=e?.message;
    if(code==='open_order_limit')return reply(429,{error:'business_busy',message:'This business has reached the number of open orders it can handle right now. Please try again a little later.',retry:true});
    if(['invalid_order_limit','invalid_destination','invalid_channel','invalid_code','consent_required'].includes(code))return reply(400,{error:code});
    if(code==='channel_unavailable')return reply(409,{error:code,message:'This way of getting updates is not available yet.'});
    if(code==='order_limit_stale')return reply(409,{error:code});
    if(code==='quote_unavailable_or_stale')return reply(409,{error:code});
    if(code==='invalid_counteroffer')return reply(400,{error:code});
    if(['invalid_currency','invalid_reconciliation'].includes(code))return reply(400,{error:code});
    if(code==='rate_limited_or_unavailable')return reply(429,{error:'rate_limited'});
    if(code==='already_verified')return reply(409,{error:code});
    if(code==='email_unavailable')return reply(503,{error:'email_temporarily_unavailable',message:'We cannot send email right now. Please try again later.',retry:true});
    if(['invalid_credentials','platform_authentication_required'].includes(code))return reply(401,{error:'invalid_credentials'});
    if(code==='mfa_required')return reply(401,{error:code});
    if(['mfa_already_enrolled','mfa_not_pending','mfa_not_enrolled'].includes(code))return reply(409,{error:code});
    if(code==='capacity_restricted')return reply(503,{error:code,message:'Tentaship has reached its safe capacity for new accounts, products or pictures. Your existing business, customers and orders are not affected. Please try again later.',retry:true});
    if(code==='capacity_configuration_invalid')return reply(503,{error:'storage_unavailable'});
    if(code==='mfa_unavailable')return reply(503,{error:code});
    if(code==='institutional_unavailable')return reply(403,{error:code});
    if(code==='transition_not_allowed')return reply(409,{error:code});
    if(code==='institutional_enrollment_unavailable')return reply(400,{error:'invalid_enrollment'});
    if(['consent_not_revocable','invalid_revision','invalid_request_token'].includes(code))return reply(409,{error:'consent_not_revocable'});
    if(['invalid_contact','invalid_location','invalid_contact_topic','consent_required','invalid_profile','invalid_order','invalid_notice','invalid_preference'].includes(code))return reply(400,{error:code});
    if(['contact_stale','contact_unavailable','delivery_location_conflict','profile_stale','preference_stale'].includes(code))return reply(409,{error:code});
    if(code==='invalid_message')return reply(400,{error:code});
    if(['message_limit','request_not_open'].includes(code))return reply(409,{error:code});
    if(['invalid_checkout_quote','invalid_fulfilment','invalid_finance_event','invalid_customer_details','invalid_customer_phone','explicit_checkout_consent_required'].includes(code))return reply(400,{error:code});
    if(['checkout_mode_disabled','checkout_terms_changed','delivery_zone_unavailable','delivery_zone_not_applicable','delivery_currency_mismatch','checkout_amount_limit','finance_unavailable_or_balance_exceeded','fulfilment_unavailable_or_stale','delivery_unavailable_or_stale'].includes(code))return reply(409,{error:code});
    if(['invalid_design','invalid_name','invalid_timezone','invalid_classification','invalid_country_code','invalid_phone','invalid_request_key','invalid_location','invalid_industry','invalid_entry_kind','invalid_product_details','invalid_local_image_reference','invalid_upload','invalid_raster','encoded_image_size_limit','unsupported_product_details','invalid_storefront_alias','unsupported_stock_configuration'].includes(code))return reply(400,{error:code});
    if(['profile_unavailable','business_unavailable','request_key_conflict','location_unavailable','location_in_use','catalogue_unavailable','entry_media_limit','publication_unavailable','storefront_unavailable','stock_unavailable','not_found_or_stale_revision'].includes(code))return reply(409,{error:code});
    if(['invalid_settings','invalid_delivery_fee','invalid_delivery_zones','invalid_delivery_zone','invalid_request','invalid_quote','unsupported_quote_line','invalid_offer','invalid_contract_amounts','invalid_reschedule'].includes(code))return reply(400,{error:code});
    if(['settings_unavailable','quote_unavailable','quote_offer_unavailable_or_stale','request_unavailable_or_stale','booking_unavailable_or_stale','reschedule_unavailable_or_stale','quote_conversion_unavailable','price_changed','unsupported_request_transition'].includes(code))return reply(409,{error:code});
    if(['invalid_group_kind','duplicate_variant','invalid_schedule','invalid_qr','invalid_context','invalid_status'].includes(code))return reply(400,{error:code});
    if(code==='qr_unavailable')return reply(409,{error:code});
    if(['invalid_analytics_filter','invalid_service_rule','invalid_closed_dates','invalid_walkin_action'].includes(code))return reply(400,{error:code});
    if(['service_rule_unavailable_or_stale','service_rule_required','service_mode_restricted','service_duration_restricted','ambiguous_service_time','outside_service_window','service_unavailable','walkin_unavailable_or_stale','walkin_transition_not_allowed'].includes(code))return reply(409,{error:code});
    if(['invalid_resource','invalid_controls','invalid_review','invalid_admin_change'].includes(code))return reply(400,{error:code});
    if(code==='platform_forbidden')return reply(403,{error:code});
    if(code==='invalid_promotion'||code==='invalid_promotion_media')return reply(400,{error:code});
    if(['promotion_unavailable_or_stale','promotion_live_limit','promotion_media_limit'].includes(code))return reply(409,{error:code});
    if(['platform_forbidden_or_stale','free_policy_stale','review_prerequisites_required','consent_stale','review_required'].includes(code))return reply(409,{error:code});
    if(['invalid_case','invalid_policy_scope','invalid_policy_content','invalid_update','invalid_cursor'].includes(code))return reply(400,{error:code});
    if(code==='self_review_forbidden')return reply(403,{error:code});
    if(['governance_stale','privacy_unavailable'].includes(code))return reply(409,{error:code});
    if(['invalid_reservation','invalid_action'].includes(code))return reply(400,{error:code});
    if(['reservation_unavailable','hold_unavailable_or_stale','commercial_hold_managed_by_request','compensation_unavailable_or_stale','reservation_conversion_unavailable','expiry_job_unavailable'].includes(code))return reply(409,{error:code});
    if(code==='media_unavailable')return reply(503,{error:code});
    if(['invalid_alert','invalid_workspace_revision','invalid_review_request','invalid_free_policy'].includes(code))return reply(400,{error:code});
    if(['review_unavailable','review_not_required','review_already_pending','business_review_first','menu_incomplete','review_stale','stale_review','item_unavailable','publication_approval_required'].includes(code))return reply(409,{error:code});
    if(['stale_workspace_revision','material_classification_unavailable','unchanged_classification'].includes(code))return reply(409,{error:code});
    if([
      'invalid_discovery_filter',
      'invalid_discovery_consent'
    ].includes(code))return reply(400,{error:code});

    if([
      'stale_revision',
      'discovery_retry_next_second'
    ].includes(code))return reply(409,{error:code});

    if(code==='invalid_origin')
      return reply(403,{error:code});

    if(code==='not_found')return reply(404,{error:code});
    if(['invalid_hours','invalid_follow','invalid_brand_role','invalid_report','invalid_dispute','invalid_verification','invalid_announcement'].includes(code))return reply(400,{error:code});
    if(['hours_stale','follow_unavailable','follow_expired','follower_limit','table_ordering_disabled','report_stale','report_unavailable','dispute_stale','dispute_exists','verification_stale','announcement_stale'].includes(code))return reply(409,{error:code});
    if(code==='authentication_required')return reply(401,{error:code});
    if(code==='reauthentication_required')return reply(403,{error:code});
    if(code==='reauthentication_unavailable')return reply(409,{error:code});
    if(code==='invalid_recovery_token')return reply(400,{error:code});
    if(['invalid_email','invalid_password','invalid_reference','invalid_basket','invalid_transition','invalid_order','unsupported_order_line','duplicate_line','invalid_variant','unsupported_variant_options'].includes(code))return reply(400,{error:code});
    if(['account_unavailable','order_unavailable_or_stale','order_allocation_unavailable_or_stale','order_unavailable_or_terms_changed','publication_changed','idempotency_conflict','prices_not_displayed','mixed_currency_order','invalid_price','order_amount_limit'].includes(code))return reply(409,{error:code});
    if(process.env.TCDC_TEST_DEBUG)console.error('DEBUG',e?.message);
    return reply(503,{error:'storage_unavailable'});
  }
 };
}
