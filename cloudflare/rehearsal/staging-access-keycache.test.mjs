import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createStagingBoundary,KEY_CACHE_TTL_SECONDS,KEY_REFRESH_COOLDOWN_SECONDS,KEY_STALE_SECONDS} from '../staging-access.mjs';
// UAT-FINAL-R01 item 01: a page loads ~10 assets at once; every one is verified against the issuer's signing keys. Fetching the keys per
// request let one transient failure turn a stylesheet into a 403 while the HTML rendered (unstyled page, oversized logo, no navigation).
const host='commerce-staging.tentaship.com',issuer='https://infinicus-security-preview-pages.cloudflareaccess.com',aud='a'.repeat(64),email='tester@example.invalid',t0=1800000000;
const env={TCDC_ENVIRONMENT:'staging',TCDC_RUNTIME:'restricted-staging-v1',TCDC_EXPIRY_ENABLED:'0',TCDC_STAGING_HOST:host,TCDC_ACCESS_ISSUER:issuer,TCDC_ACCESS_AUD:aud,TCDC_STAGING_ACCESS_EMAILS:JSON.stringify([email])};
const mk=kid=>{const pair=generateKeyPairSync('rsa',{modulusLength:2048});return {pair,kid,jwk:{...pair.publicKey.export({format:'jwk'}),kid,alg:'RS256',use:'sig'}};};
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function token(k,{claims={},at=t0}={}){
 const h=b64({alg:'RS256',kid:k.kid}),p=b64({iss:issuer,aud:[aud],type:'app',sub:'fixture-subject',email,iat:at-1,exp:at+86400-1,...claims});
 return h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),k.pair.privateKey).toString('base64url');
}
const req=jwt=>new Request('https://'+host+'/assets/storefront.css',{headers:{'Cf-Access-Jwt-Assertion':jwt}});
function harness(keys,{clock={t:t0}}={}){
 const state={calls:0,fail:0,status:200,keys};
 const fetchKeys=async()=>{state.calls++;if(state.fail>0){state.fail--;throw Error('network');}return state.status===200?Response.json({keys:state.keys.map(k=>k.jwk)}):new Response('x',{status:state.status});};
 const stages=[];
 const verify=createStagingBoundary(env,{now:()=>clock.t,fetchKeys,onDenied:s=>stages.push(s)});
 return {state,verify,stages,clock};
}
test('ten simultaneous asset requests share one key fetch and all pass',async()=>{
 const k=mk('k1'),h=harness([k]);
 const results=await Promise.all(Array.from({length:10},()=>h.verify(req(token(k)))));
 assert.ok(results.every(r=>/^access:[a-f0-9]{64}$/.test(r)));
 assert.equal(h.state.calls,1);
});
test('keys are reused within the TTL and refreshed after it',async()=>{
 const k=mk('k1'),h=harness([k]);
 assert.ok(await h.verify(req(token(k))));
 h.clock.t=t0+KEY_CACHE_TTL_SECONDS-1;assert.ok(await h.verify(req(token(k,{at:h.clock.t}))));assert.equal(h.state.calls,1);
 h.clock.t=t0+KEY_CACHE_TTL_SECONDS+1;assert.ok(await h.verify(req(token(k,{at:h.clock.t}))));assert.equal(h.state.calls,2);
});
test('one transient failure (network error or 5xx) is retried once and the request still succeeds',async()=>{
 const k=mk('k1');
 const a=harness([k]);a.state.fail=1;assert.ok(await a.verify(req(token(k))));assert.equal(a.state.calls,2);
 const b=harness([k]);b.state.fail=2;assert.equal(await b.verify(req(token(k))),null);assert.equal(b.stages.at(-1),'signing_keys');assert.equal(b.state.calls,2);
 const c=harness([k]);c.state.status=503;assert.equal(await c.verify(req(token(k))),null);assert.equal(c.stages.at(-1),'signing_key_response');assert.equal(c.state.calls,2);
});
test('stale-if-error: published keys keep working for a bounded hour while the issuer is unreachable, never longer',async()=>{
 const k=mk('k1'),h=harness([k]);
 assert.ok(await h.verify(req(token(k))));
 h.state.fail=1000;
 h.clock.t=t0+KEY_CACHE_TTL_SECONDS+KEY_STALE_SECONDS-1;assert.ok(await h.verify(req(token(k,{at:h.clock.t}))));
 h.clock.t=t0+KEY_CACHE_TTL_SECONDS+KEY_STALE_SECONDS+1;assert.equal(await h.verify(req(token(k,{at:h.clock.t}))),null);assert.equal(h.stages.at(-1),'signing_keys');
});
test('an unknown key id forces at most one refresh per cooldown (no fetch amplification), and a rotated key is then accepted',async()=>{
 const k1=mk('k1'),k2=mk('k2'),h=harness([k1]);
 assert.ok(await h.verify(req(token(k1))));assert.equal(h.state.calls,1);
 // Claims are unsigned until the signature check, so an attacker can present any kid with otherwise plausible claims.
 for(let i=0;i<25;i++)assert.equal(await h.verify(req(token(k2))),null);
 assert.equal(h.state.calls,1);assert.equal(h.stages.at(-1),'signing_key_selection');
 h.state.keys=[k1,k2];h.clock.t=t0+KEY_REFRESH_COOLDOWN_SECONDS+1;
 assert.ok(await h.verify(req(token(k2,{at:h.clock.t}))));assert.equal(h.state.calls,2);
 for(let i=0;i<10;i++)assert.ok(await h.verify(req(token(k2,{at:h.clock.t}))));assert.equal(h.state.calls,2);
});
test('caching never weakens verification: wrong signer, tampered claims, expiry, identity, audience and excessive lifetime are still refused',async()=>{
 const k=mk('k1'),impostor=mk('k1'),h=harness([k]);
 assert.ok(await h.verify(req(token(k))));
 assert.equal(await h.verify(req(token(impostor))),null);assert.equal(h.stages.at(-1),'signature');
 const good=token(k),[a,p,s]=good.split('.'),forged=JSON.parse(Buffer.from(p,'base64url'));forged.email='intruder@example.invalid';
 assert.equal(await h.verify(req([a,Buffer.from(JSON.stringify(forged)).toString('base64url'),s].join('.'))),null);assert.equal(h.stages.at(-1),'identity');
 forged.email=email;forged.sub='other-subject';assert.equal(await h.verify(req([a,Buffer.from(JSON.stringify(forged)).toString('base64url'),s].join('.'))),null);assert.equal(h.stages.at(-1),'signature');
 assert.equal(await h.verify(req(token(k,{claims:{exp:t0}}))),null);assert.equal(h.stages.at(-1),'lifetime');
 assert.equal(await h.verify(req(token(k,{claims:{aud:['b'.repeat(64)]}}))),null);assert.equal(h.stages.at(-1),'audience');
 assert.equal(await h.verify(req(token(k,{claims:{iat:t0-1,exp:t0+604801}}))),null);assert.equal(h.stages.at(-1),'lifetime');
 assert.ok(await h.verify(req(token(k,{claims:{iat:t0-1,exp:t0+86399}}))));
 assert.equal(h.state.calls,1);
});
