// TCDC-PUBLIC-ACCESS-01: public transport, separated from merchant and named MFA auth.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPublicBoundary,publicConfig} from '../public-access.mjs';
import {createD1Core} from './application-core-d1.mjs';
import {makeFixture,ids,tok} from './attendance-fixture.mjs';

const env={TCDC_ENVIRONMENT:'production',TCDC_RUNTIME:'public-production-v1',TCDC_EXPIRY_ENABLED:'0',TCDC_PUBLIC_HOST:'tentaship.uk',TCDC_NAMESPACE:'a'.repeat(32)};
function request(path='/',{method='GET',host='tentaship.uk',ip='203.0.113.5',headers={},body}={}){
  return new Request('https://'+host+path,{method,headers:{...(ip?{'CF-Connecting-IP':ip}:{}),...headers},body});
}
test('public production config refuses staging, alternate hosts and malformed namespace',()=>{
  assert.deepEqual(publicConfig(env),{host:'tentaship.uk',namespace:'a'.repeat(32)});
  for(const delta of [{TCDC_RUNTIME:'restricted-production-v1'},{TCDC_ENVIRONMENT:'staging'},{TCDC_PUBLIC_HOST:'tentaship.com'},{TCDC_PUBLIC_HOST:'www.tentaship.uk'},{TCDC_NAMESPACE:'b'},{TCDC_EXPIRY_ENABLED:'1'}])
    assert.throws(()=>publicConfig({...env,...delta}));
});
test('anonymous GET/HEAD allowed only on official hostname, Cloudflare-origin identity required',async()=>{
  const verify=createPublicBoundary(env);
  const origin=await verify(request('/discover'));
  assert.match(origin,/^public:[a-f0-9]{64}$/);
  assert.equal(await verify(request('/discover')),origin);
  assert.notEqual(await verify(request('/discover',{ip:'203.0.113.6'})),origin);
  for(const r of [request('/discover',{host:'tentaship.com'}),request('/',{host:'www.tentaship.uk'}),request('/',{ip:null}),request('/',{ip:'not-an-ip'}),request('/',{ip:'999.1.1.1'})])assert.equal(await verify(r),null);
  assert.match(await verify(request('/help',{method:'HEAD'})),/^public:/);
});
test('public mutations are strictly same-origin and reject cross-site requests',async()=>{
  const verify=createPublicBoundary(env);
  const good={method:'POST',headers:{Origin:'https://tentaship.uk','Sec-Fetch-Site':'same-origin'}};
  assert.match(await verify(request('/api/v1/pcom/register',{...good,body:'{}'})),/^public:/);
  for(const headers of [{},{Origin:'https://evil.example'},{Origin:'https://tentaship.com'},{Origin:'https://tentaship.uk','Sec-Fetch-Site':'cross-site'}])
    assert.equal(await verify(request('/api/v1/pcom/register',{method:'POST',headers,body:'{}'})),null);
});
test('core serves discovery anonymously but refuses requests rejected by the public boundary',async()=>{
  let dbCalls=0,assetCalls=0;
  const db={prepare(){dbCalls++;return {first:async()=>({ok:1})};},batch:async()=>[]};
  const app=createD1Core({db,custody:randomBytes(32),environment:'public-production',origin:()=> 'test',
    authorizeStaging:createPublicBoundary(env),loadAsset:async()=>{assetCalls++;return '<html>Test</html>';}});
  assert.equal((await app(request('/'))).status,303);
  assert.equal((await app(request('/'))).headers.get('location'),'/discover');
  assert.equal((await app(request('/discover'))).status,200);
  assert.equal((await app(request('/merchant/personal'))).status,200);
  assert.equal(assetCalls,2);
  const before=dbCalls;
  assert.equal((await app(request('/merchant/personal',{host:'example.com'}))).status,403);
  assert.equal((await app(request('/merchant/personal',{ip:null}))).status,403);
  assert.equal((await app(request('/api/v1/auth/register',{method:'POST',body:'{}'}))).status,403);
  assert.equal(dbCalls,before);
  assert.throws(()=>createD1Core({db,custody:randomBytes(32),environment:'public-production',origin:()=> 'test',loadAsset:async()=>''}));
});

test('public production does not grant merchant or institutional privileges',async t=>{
  const fixture=await makeFixture(t,'public-access-01-tenant',{enforceMfa:false});
  const app=createD1Core({db:fixture.db,custody:randomBytes(32),environment:'public-production',
    origin:()=> 'ignored',authorizeStaging:createPublicBoundary(env),loadAsset:async()=>'<html>fixture</html>'});
  const api=(path,token)=>app(request(path,{headers:token?{Authorization:'Bearer '+token}:{}}));
  const overview='/api/v1/businesses/'+ids.bizA+'/overview';
  const anonymous=await api(overview);
  assert.notEqual(anonymous.status,200,'anonymous merchant overview must not succeed');
  assert.ok([401,403,404].includes(anonymous.status),'merchant overview rejects anonymous requests');
  const other=await api(overview,tok.ownerB);
  assert.notEqual(other.status,200,'cross-tenant merchant overview must not succeed');
  const owner=await api(overview,tok.ownerA);
  assert.equal(owner.status,200,'authorized same-tenant merchant continues functioning');
  const admin=await api('/api/v1/platform/free-onboarding');
  assert.notEqual(admin.status,200,'anonymous platform operation must not succeed');
});
