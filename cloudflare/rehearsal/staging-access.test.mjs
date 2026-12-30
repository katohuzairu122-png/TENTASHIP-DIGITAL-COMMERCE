import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,randomBytes} from 'node:crypto';
import {createStagingBoundary,stagingConfig} from '../staging-access.mjs';
import {createD1Core} from './application-core-d1.mjs';
const host='commerce-staging.tentaship.com',issuer='https://infinicus-security-preview-pages.cloudflareaccess.com',aud='a'.repeat(64),email='tester@example.invalid',t=1800000000;
const env={TCDC_ENVIRONMENT:'staging',TCDC_RUNTIME:'restricted-staging-v1',TCDC_EXPIRY_ENABLED:'0',TCDC_STAGING_HOST:host,TCDC_ACCESS_ISSUER:issuer,TCDC_ACCESS_AUD:aud,TCDC_STAGING_ACCESS_EMAILS:JSON.stringify([email])};
const pair=generateKeyPairSync('rsa',{modulusLength:2048}),other=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...pair.publicKey.export({format:'jwk'}),kid:'fixture-key',alg:'RS256',use:'sig'};
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function token(claims={},header={},privateKey=pair.privateKey){
 const h=b64({alg:'RS256',kid:'fixture-key',...header}),p=b64({iss:issuer,aud:[aud],type:'app',sub:'fixture-subject',email,iat:t-1,exp:t+300,...claims});
 return h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),privateKey).toString('base64url');
}
function req(jwt,{path='/merchant/orders',url='https://'+host,method='GET',headers={}}={}){
 return new Request(url+path,{method,headers:{...(jwt===undefined?{}:{'Cf-Access-Jwt-Assertion':jwt}),...headers}});
}
test('pinned Access JWT verification, exact hostname, human allowlist and CSRF boundary',async()=>{
 let keyCalls=0;
 const verify=createStagingBoundary(env,{now:()=>t,fetchKeys:async(url,options)=>{
  keyCalls++;assert.equal(url,issuer+'/cdn-cgi/access/certs');assert.equal(options.redirect,'manual');return Response.json({keys:[jwk]});
 }});
 const jwt=token(),origin=await verify(req(jwt));assert.match(origin,/^access:[a-f0-9]{64}$/);
 assert.equal(await verify(req(jwt)),origin);
 assert.equal(await verify(req(token({sub:'different-subject'})))===origin,false);
 const before=keyCalls;
 for(const request of [
  req(undefined),req(jwt,{url:'http://'+host}),req(jwt,{url:'https://other.tentaship.com'}),req(jwt,{url:'http://localhost'}),
  req(jwt,{method:'POST'}),req(jwt,{method:'POST',headers:{Origin:'https://evil.example'}}),
  req(jwt,{method:'POST',headers:{Origin:'https://'+host,'Sec-Fetch-Site':'cross-site'}}),
  req(token({email:'not-approved@example.invalid'})),req(token({iss:'https://attacker.cloudflareaccess.com'})),req(token({aud:['b'.repeat(64)]})),
  req(token({exp:t})),req(token({iat:t+90})),req(token({nbf:t+90})),req(token({iat:t-1,exp:t+604800})),
  req(token({type:'service'})),req(token({sub:''})),req(token({}, {alg:'none'})),req(token({}, {jku:'https://evil.example'}))
 ])assert.equal(await verify(request),null);
 assert.equal(keyCalls,before);
 assert.equal(await verify(req(token({}, {},other.privateKey))),null);
 assert.equal(await verify(req(jwt,{method:'POST',headers:{Origin:'https://'+host,'Sec-Fetch-Site':'same-origin'}})),origin);
 for(const bad of [{TCDC_ENVIRONMENT:'production'},{TCDC_EXPIRY_ENABLED:'1'},{TCDC_ACCESS_AUD:''},{TCDC_STAGING_ACCESS_EMAILS:'[]'},{TCDC_ACCESS_ISSUER:'https://evil.example'}])assert.throws(()=>stagingConfig({...env,...bad}));
 for(const answer of [()=>new Response('error',{status:503}),()=>Response.json({keys:[jwk,jwk]}),()=>Response.json({keys:[{...jwk,kid:'other'}]}),()=>new Response('x'.repeat(65537))]){
  const unavailable=createStagingBoundary(env,{now:()=>t,fetchKeys:async()=>answer()});assert.equal(await unavailable(req(jwt)),null);
 }
});
test('staging boundary runs before D1 and every frontend asset; loopback remains separate',async()=>{
 let dbCalls=0,assetCalls=0;
 const db={prepare(){dbCalls++;return {first:async()=>({ok:1})};},batch:async()=>[]};
 const opts={db,custody:randomBytes(32),origin:()=> 'fixture',loadAsset:async()=>{assetCalls++;return '<html>fixture</html>';}};
 const authorizeStaging=createStagingBoundary(env,{now:()=>t,fetchKeys:async()=>Response.json({keys:[jwk]})});
 const app=createD1Core({...opts,environment:'restricted-staging',authorizeStaging});
 assert.equal((await app(req(undefined))).status,403);
 assert.equal((await app(req(token(),{url:'http://localhost'}))).status,403);
 assert.equal((await app(req(undefined,{path:'/assets/orders.js'}))).status,403);
 assert.equal((await app(req(undefined,{path:'/api/v1/auth/register',method:'POST'}))).status,403);
 assert.equal(dbCalls,0);assert.equal(assetCalls,0);
 assert.equal((await app(req(token()))).status,200);assert.equal(dbCalls,1);assert.equal(assetCalls,1);
 const local=createD1Core({...opts,environment:'test'});
 assert.equal((await local(req(token()))).status,403);
 assert.equal((await local(req(undefined,{url:'http://localhost'}))).status,200);
 assert.throws(()=>createD1Core({...opts,environment:'test',authorizeStaging}));
 assert.throws(()=>createD1Core({...opts,environment:'restricted-staging'}));
});

test('signed browser cookie fallback and bounded rejection diagnostics',async()=>{
 const stages=[],verify=createStagingBoundary(env,{now:()=>t,fetchKeys:async()=>Response.json({keys:[jwk]}),onDenied:s=>stages.push(s)});
 const jwt=token(),cookie='CF_Authorization='+jwt;
 const origin=await verify(req(jwt));
 assert.equal(await verify(req(undefined,{headers:{Cookie:'other=value; '+cookie}})),origin);
 assert.equal(await verify(req(undefined,{method:'POST',headers:{Cookie:cookie,Origin:'https://'+host}})),origin);
 assert.equal(await verify(req(undefined,{method:'POST',headers:{Cookie:cookie,Origin:'https://evil.example'}})),null);
 assert.equal(stages.at(-1),'origin');
 assert.equal(await verify(req(undefined,{headers:{Cookie:cookie+'; '+cookie}})),null);
 assert.equal(stages.at(-1),'assertion');
 assert.equal(await verify(req('invalid',{headers:{Cookie:cookie}})),null);
 assert.equal(stages.at(-1),'token_format');
 assert.equal(await verify(req(undefined,{headers:{Cookie:'CF_Authorization='+token({}, {},other.privateKey)}})),null);
 assert.equal(stages.at(-1),'signature');
 assert.equal(await verify(req(undefined,{headers:{Cookie:'CF_Authorization='+token({email:'other@example.invalid'})}})),null);
 assert.equal(stages.at(-1),'identity');
 assert.equal(await verify(req(token({exp:t}))),null);
 assert.equal(stages.at(-1),'lifetime');
 const outage=createStagingBoundary(env,{now:()=>t,fetchKeys:async()=>{throw Error('fixture');},onDenied:s=>stages.push(s)});
 assert.equal(await outage(req(jwt)),null);assert.equal(stages.at(-1),'signing_keys');
});

test('diagnostics distinguish signed claim and key failures without exposing credentials',async()=>{
 const stages=[],verify=createStagingBoundary(env,{now:()=>t,fetchKeys:async()=>Response.json({keys:[jwk]}),onDenied:s=>stages.push(s)});
 for(const [claims,expected] of [[{iss:'https://other.example'},'issuer'],[{aud:['b'.repeat(64)]},'audience'],[{nbf:t+60},'not_before']]){
  assert.equal(await verify(req(token(claims))),null);assert.equal(stages.at(-1),expected);
 }
 const noKey=createStagingBoundary(env,{now:()=>t,fetchKeys:async()=>Response.json({keys:[{...jwk,kid:'rotated'}]}),onDenied:s=>stages.push(s)});
 assert.equal(await noKey(req(token())),null);assert.equal(stages.at(-1),'signing_key_selection');
});

 test('signing-key fetch supports pinned Workers compatibility and refuses every redirect',async()=>{
 const stages=[];let calls=0;
 const verify=createStagingBoundary(env,{now:()=>t,onDenied:s=>stages.push(s),fetchKeys:async(url,options)=>{
  calls++;assert.equal(url,issuer+'/cdn-cgi/access/certs');assert.equal(options.redirect,'manual');
  return new Response(JSON.stringify({keys:[jwk]}),{status:302,headers:{Location:'https://untrusted.example/keys','Content-Type':'application/json'}});
 }});
 assert.equal(await verify(req(token())),null);assert.equal(calls,1);assert.equal(stages.at(-1),'signing_key_response');
});

test('authenticated staging navigation canonicalizes only known HTML pages and root',async()=>{
 let assetCalls=0;
 const db={prepare(){return {first:async()=>({ok:1})};},batch:async()=>[]};
 const opts={db,custody:randomBytes(32),origin:()=> 'fixture',loadAsset:async()=>{assetCalls++;return '<html>fixture</html>';}};
 const authorizeStaging=createStagingBoundary(env,{now:()=>t,fetchKeys:async()=>Response.json({keys:[jwk]})});
 const app=createD1Core({...opts,environment:'restricted-staging',authorizeStaging});
 const jwt=token();
 for(const [path,location] of [['/','/merchant/personal'],['/?next=https://evil.example','/merchant/personal'],['/merchant/personal?opaque=fixture','/merchant/personal'],['/platform/governance?opaque=fixture','/platform/governance']]){
  const r=await app(req(jwt,{path}));assert.equal(r.status,303);assert.equal(r.headers.get('location'),location);assert.equal(await r.text(),'');assert.equal(r.headers.get('cache-control'),'no-store');
 }
 const head=await app(req(jwt,{path:'/merchant/personal?opaque=fixture',method:'HEAD'}));assert.equal(head.status,303);assert.equal(await head.text(),'');
 for(const path of ['/api/v1/auth/register?opaque=fixture','/assets/orders.js?opaque=fixture','/unknown?opaque=fixture'])assert.equal((await app(req(jwt,{path}))).status,400);
 assert.equal((await app(req(jwt,{path:'/merchant/personal?opaque=fixture',method:'POST',headers:{Origin:'https://'+host}}))).status,400);
 assert.equal((await app(req(undefined,{path:'/merchant/personal?opaque=fixture'}))).status,403);
 assert.equal((await app(req(undefined,{path:'/'}))).status,403);
 assert.equal(assetCalls,0);
 assert.equal((await app(req(jwt,{path:'/merchant/personal'}))).status,200);assert.equal(assetCalls,1);
 const local=createD1Core({...opts,environment:'test'});
 assert.equal((await local(req(undefined,{url:'http://localhost',path:'/merchant/personal?opaque=fixture'}))).status,400);
});
