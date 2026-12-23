// NEW-TDC-07-R01: per-route audit of every API route literal in the Python reference engine against the Worker route table.
// Each Python literal must be classified. 'native' routes must be served by the Worker; 'excluded' routes must NOT be (so a silent
// change either way fails here) and carry a justification tied to the Owner-approved MVP scope. Read-only; no database access.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {workerApiRouteKnown} from './application-core-d1.mjs';
const I='1'.repeat(32),X=(m,p)=>({m,p:p.replaceAll('{id}',I)});
export const AUDIT={
 '/api/v1/': {n:'dispatch prefix, not a route'},
 '/api/v1/health': {s:X('GET','/api/v1/health'),c:'native',n:'added in R01: liveness only, no data'},
 '/api/v1/ready': {s:X('GET','/api/v1/ready'),c:'excluded',n:'Worker fails closed per request (environment assertion + schema checks); a separate readiness route adds no MVP value'},
 '/api/v1/auth/invitations/accept': {s:X('POST','/api/v1/auth/invitations/accept'),c:'excluded',n:'staff invitations need verified email delivery (provider not activated, Owner authorization pending); owner/manager MVP does not require staff onboarding'},
 '/api/v1/auth/invitations/preview': {s:X('POST','/api/v1/auth/invitations/preview'),c:'excluded',n:'same staff-invitation family as invitations/accept; deferred with verified email delivery'},
 '/api/v1/auth/recovery/confirm': {s:X('POST','/api/v1/auth/recovery/reset'),c:'native',n:'native name is /auth/recovery/reset (NEW-TDC-04)'},
 '/api/v1/auth/security': {s:X('GET','/api/v1/auth/account'),c:'native',n:'native equivalent /auth/account (verification, MFA and session status)'},
 '/api/v1/auth/sessions/revoke-all': {s:X('POST','/api/v1/auth/sessions/revoke-all'),c:'native',n:'MVP-01'},
 '/api/v1/auth/sessions/rotate': {s:X('POST','/api/v1/auth/sessions/rotate'),c:'excluded',n:'sessions expire in 1 h and can be revoked; rotation is not required for the MVP'},
 '/api/v1/auth/verification/confirm': {s:X('POST','/api/v1/auth/verify-email/confirm'),c:'native',n:'native name is /auth/verify-email/confirm'},
 '/api/v1/businesses/(': {n:'regex prefix fragment, covered by the concrete business routes below'},
 '/api/v1/businesses/([a-f0-9]{32})/(regional|data-inventory)': {s:X('GET','/api/v1/businesses/{id}/regional'),c:'excluded',n:'regional preferences and data inventory are governance extras; no currency conversion/taxation is claimed; MVP uses explicit per-item currency'},
 '/api/v1/businesses/([a-f0-9]{32})/analytics': {s:X('GET','/api/v1/businesses/{id}/analytics'),c:'excluded',n:'commerce intelligence is outside the approved MVP; attendance analytics is native'},
 '/api/v1/businesses/([a-f0-9]{32})/branches/([a-f0-9]{32})/inventory(?:/([a-f0-9]{32})(?:/(reconcile|reservations|history|expire)(?:/([a-f0-9]{32})/(release|consume))?)?)?': {s:X('GET','/api/v1/businesses/{id}/branches/{id}/inventory'),c:'native'},
 '/api/v1/businesses/([a-f0-9]{32})/branches/([a-f0-9]{32})/inventory/expiry-jobs': {s:X('POST','/api/v1/businesses/{id}/branches/{id}/inventory/expiry-jobs'),c:'native'},
 '/api/v1/businesses/([a-f0-9]{32})/branches/([a-f0-9]{32})/inventory/sweep': {s:X('POST','/api/v1/businesses/{id}/branches/{id}/inventory/sweep'),c:'native'},
 '/api/v1/businesses/([a-f0-9]{32})/catalogues/([a-f0-9]{32})/entries/([a-f0-9]{32})/images': {s:X('POST','/api/v1/businesses/{id}/catalogues/{id}/entries/{id}/images'),c:'native'},
 '/api/v1/businesses/([a-f0-9]{32})/catalogues/([a-f0-9]{32})/storefront': {s:X('GET','/api/v1/businesses/{id}/catalogues/{id}/storefront'),c:'excluded',n:'Batch 07 template designer; the R02 customer menu replaces merchant styling for the MVP and never accepts merchant HTML/CSS'},
 '/api/v1/businesses/([a-f0-9]{32})/images/([a-f0-9]{32})': {c:'native',n:'served by the media branch of the application core (private, tenant-checked); verified by menu-storefront.test.mjs'},
 '/api/v1/businesses/([a-f0-9]{32})/industry-packages': {s:X('GET','/api/v1/businesses/{id}/industry-packages'),c:'excluded',n:'starter presets are optional; R02 fast item entry covers quick setup; no fabricated products'},
 '/api/v1/businesses/([a-f0-9]{32})/invitations(?:/([a-f0-9]{32}))?': {s:X('GET','/api/v1/businesses/{id}/invitations'),c:'excluded',n:'same staff-invitation family as auth/invitations; deferred with verified email delivery'},
 '/api/v1/businesses/([a-f0-9]{32})/licence': {s:X('GET','/api/v1/businesses/{id}/licence'),c:'excluded',n:'licences are operator/CLI managed; the Worker enforces them internally; a merchant read view is not an MVP requirement'},
 '/api/v1/businesses/([a-f0-9]{32})/overview': {s:X('GET','/api/v1/businesses/{id}/overview'),c:'native'},
 '/api/v1/businesses/([a-f0-9]{32})/pcom': {s:X('GET','/api/v1/businesses/{id}/pcom'),c:'native'},
 '/api/v1/businesses/([a-f0-9]{32})/pcom/locations': {s:X('GET','/api/v1/businesses/{id}/pcom/locations'),c:'native'},
 '/api/v1/businesses/([a-f0-9]{32})/privacy-cases(?:/([a-f0-9]{32}))?': {s:X('GET','/api/v1/businesses/{id}/privacy-cases'),c:'native'},
 '/api/v1/businesses/([a-f0-9]{32})/qr(?:/([a-f0-9]{32})(?:/(svg|analytics))?)?': {s:X('GET','/api/v1/businesses/{id}/qr'),c:'native'},
 '/api/v1/businesses/([a-f0-9]{32})/subscription(?:/(deployment-drafts))?': {s:X('GET','/api/v1/businesses/{id}/subscription'),c:'excluded',n:'subscription/dedicated-deployment drafts are inactive by Owner decision (OD-05); no billing'},
 '/api/v1/global/locales/([a-z]{2})': {s:X('GET','/api/v1/global/locales/en'),c:'excluded',n:'Worker serves localization as static i18n assets; fr/ar remain unreviewed'},
 '/api/v1/industry-packages': {s:X('GET','/api/v1/industry-packages'),c:'excluded',n:'same optional starter-preset family as the per-business route; not required for the MVP'},
 '/api/v1/institutional/enrollment/confirm': {s:X('POST','/api/v1/institutional/enrollment/confirm'),c:'native'},
 '/api/v1/institutional/login': {s:X('POST','/api/v1/institutional/login'),c:'native'},
 '/api/v1/institutional/logout': {s:X('POST','/api/v1/institutional/logout'),c:'native'},
 '/api/v1/institutional/mfa/confirm': {s:X('POST','/api/v1/institutional/mfa/confirm'),c:'native'},
 '/api/v1/institutional/mfa/start': {s:X('POST','/api/v1/institutional/mfa/start'),c:'native'},
 '/api/v1/institutional/session': {s:X('GET','/api/v1/institutional/session'),c:'native'},
 '/api/v1/integrations/events': {s:X('GET','/api/v1/integrations/events'),c:'excluded',n:'external integrations are inactive drafts by Owner decision; no data leaves the product'},
 '/api/v1/integrations/orders/(': {s:X('GET','/api/v1/integrations/orders/'+I),c:'excluded',n:'same inactive external-integration family as integrations/events; no external data flow is authorized'},
 '/api/v1/integrations/pos-sync': {s:X('POST','/api/v1/integrations/pos-sync'),c:'excluded',n:'same inactive external-integration family as integrations/events; no external data flow is authorized'},
 '/api/v1/pcom/account': {s:X('GET','/api/v1/pcom/account'),c:'native'},
 '/api/v1/pcom/profiles': {s:X('GET','/api/v1/pcom/profiles'),c:'native'},
 '/api/v1/pcom/register': {s:X('POST','/api/v1/pcom/register'),c:'native'},
 '/api/v1/platform/(overview|controls|businesses|incidents|audit)(?:/([a-f0-9]{32}))?': {s:X('GET','/api/v1/platform/overview'),c:'native'},
 '/api/v1/platform/audit-page/([0-9]{1,19})': {s:X('GET','/api/v1/platform/audit-page/1'),c:'native'},
 '/api/v1/platform/incidents/([a-f0-9]{32})/updates': {s:X('POST','/api/v1/platform/incidents/{id}/updates'),c:'native'},
 '/api/v1/platform/pcom/(': {s:X('GET','/api/v1/platform/pcom/{id}'),c:'native'},
 '/api/v1/platform/pcom/([a-f0-9]{32})': {s:X('GET','/api/v1/platform/pcom/{id}'),c:'native'},
 '/api/v1/platform/policy-drafts': {s:X('GET','/api/v1/platform/policy-drafts'),c:'native'},
 '/api/v1/platform/policy-drafts/([a-f0-9]{32})/reviews': {s:X('POST','/api/v1/platform/policy-drafts/{id}/reviews'),c:'native'},
 '/api/v1/platform/privacy-cases(?:/([a-f0-9]{32}))?': {s:X('GET','/api/v1/platform/privacy-cases'),c:'native'},
 '/api/v1/public/(orders|requests)/(': {s:X('GET','/api/v1/public/requests/{id}'),c:'native'},
 '/api/v1/public/commerce/(store|q)/(': {s:X('GET','/api/v1/public/commerce/store/{id}/requests'),c:'native',n:'/store/ native; QR-scoped (/q/) requests are served by the QR resolver path'},
 '/api/v1/public/commerce/{kind}/{key}/quote': {s:X('POST','/api/v1/public/commerce/store/{id}/quote'),c:'native'},
 '/api/v1/public/discovery': {c:'native',n:'served outside the route table by the application core; verified by discovery tests'},
 '/api/v1/public/orders/(': {s:X('GET','/api/v1/public/orders/{id}'),c:'native'},
 '/api/v1/public/pcom/storefront/': {s:X('POST','/api/v1/public/pcom/storefront/{id}/quote'),c:'native'},
 '/api/v1/public/pcom/storefront/(': {s:X('POST','/api/v1/public/pcom/storefront/{id}/orders'),c:'native'},
 '/api/v1/public/requests/(': {s:X('GET','/api/v1/public/requests/{id}'),c:'native'},
};
const literals=()=>{const out=new Set();for(const f of readdirSync(new URL('../../tcdc/',import.meta.url)).filter(f=>f.endsWith('.py')))for(const m of readFileSync(new URL('../../tcdc/'+f,import.meta.url),'utf8').matchAll(/['"]\^?(\/api\/v1\/[^'"]*)['"]/g))out.add(m[1]);return out;};
test('every Python API route literal is classified exactly once',()=>{
  const found=literals();
  const missing=[...found].filter(l=>!Object.hasOwn(AUDIT,l)),stale=Object.keys(AUDIT).filter(k=>!found.has(k));
  assert.deepEqual(missing,[],'unclassified Python routes (add to AUDIT with a justification)');
  assert.deepEqual(stale,[],'AUDIT entries no longer present in the Python engine');
});
test('classification matches the Worker route table; every exclusion has a justification',()=>{
  for(const [lit,a] of Object.entries(AUDIT)){
    if(!a.s)continue;const known=workerApiRouteKnown(a.s.p,a.s.m);
    if(a.c==='native')assert.equal(known,true,'expected native: '+lit);
    else{assert.equal(known,false,'expected excluded (unserved): '+lit);assert.ok(a.n&&a.n.length>20,'justification: '+lit);}
  }
  const excluded=Object.entries(AUDIT).filter(([,a])=>a.c==='excluded');
  assert.ok(excluded.length>=15&&excluded.length<=30,'exclusion count is reviewed: '+excluded.length);
});
