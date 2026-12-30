import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createStagingBoundary} from '../staging-access.mjs';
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
test('restricted staging accepts an exact signed 7-day Access lifetime but rejects longer, expired and future tokens',async()=>{
 const stages=[];let keyCalls=0;
 const verify=createStagingBoundary(env,{now:()=>t,fetchKeys:async()=>{keyCalls++;return Response.json({keys:[jwk]});},onDenied:s=>stages.push(s)});
 const fresh=token({iat:t-1,exp:t+604799});
 assert.match(await verify(req(fresh)),/^access:[a-f0-9]{64}$/);
 assert.match(await verify(req(token({iat:t-7200,exp:t+79200}))),/^access:[a-f0-9]{64}$/);
 assert.match(await verify(req(token({iat:t-604799,exp:t+1}))),/^access:[a-f0-9]{64}$/);
 const before=keyCalls;
 for(const claims of [{iat:t-1,exp:t+604800},{iat:t-604800,exp:t},{iat:t+31,exp:t+86400},{iat:t-1,exp:t-1},{iat:t-1.5,exp:t+300}]){
  assert.equal(await verify(req(token(claims))),null);assert.equal(stages.at(-1),'lifetime');
 }
 assert.equal(keyCalls,before);
 assert.equal(await verify(req(token({iat:t-1,exp:t+86399},{},other.privateKey))),null);assert.equal(stages.at(-1),'signature');
 assert.equal(await verify(req(token({iat:t-1,exp:t+86399,email:'not-approved@example.invalid'}))),null);assert.equal(stages.at(-1),'identity');
});
