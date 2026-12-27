// UAT-05E/F: restricted PRODUCTION boundary (local synthetic fixtures only; no Cloudflare contact).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createStagingBoundary,stagingConfig} from '../staging-access.mjs';

const host='tentaship.uk',issuer='https://synthetic-team.cloudflareaccess.com',aud='c'.repeat(64),email='owner@example.invalid',t=1800000000;
const env={TCDC_ENVIRONMENT:'production',TCDC_RUNTIME:'restricted-production-v1',TCDC_EXPIRY_ENABLED:'0',TCDC_PUBLIC_HOST:host,TCDC_ACCESS_ISSUER:issuer,TCDC_ACCESS_AUD:aud,TCDC_PRODUCTION_ACCESS_EMAILS:JSON.stringify([email])};
const pair=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...pair.publicKey.export({format:'jwk'}),kid:'k',alg:'RS256',use:'sig'};
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt=(claims={})=>{const h=b64({alg:'RS256',kid:'k'}),p=b64({iss:issuer,aud:[aud],type:'app',sub:'s',email,iat:t-1,exp:t+300,...claims});return h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),pair.privateKey).toString('base64url');};
const req=(token,url='https://'+host+'/discover')=>new Request(url,{headers:token?{'Cf-Access-Jwt-Assertion':token}:{}});

test('production boundary accepts only the official host, the production audience and the allowlisted person',async()=>{
  const verify=createStagingBoundary(env,{now:()=>t,fetchKeys:async()=>Response.json({keys:[jwk]})});
  assert.match(await verify(req(jwt())),/^access:[a-f0-9]{64}$/);
  for(const r of [req(undefined),req(jwt(),'https://commerce-staging.tentaship.com/discover'),req(jwt(),'https://tentaship.com/discover'),req(jwt(),'https://www.tentaship.uk/discover'),
    req(jwt({email:'other@example.invalid'})),req(jwt({aud:['d'.repeat(64)]})),req(jwt({iss:'https://attacker.cloudflareaccess.com'}))])assert.equal(await verify(r),null);
});
test('production configuration fails closed on any mismatch and never mixes with staging values',()=>{
  assert.ok(stagingConfig(env));
  for(const bad of [{TCDC_RUNTIME:'restricted-staging-v1'},{TCDC_EXPIRY_ENABLED:'1'},{TCDC_PUBLIC_HOST:'tentaship.com'},{TCDC_PUBLIC_HOST:'commerce-staging.tentaship.com'},{TCDC_ACCESS_ISSUER:'https://evil.example'},{TCDC_ACCESS_AUD:'x'},{TCDC_PRODUCTION_ACCESS_EMAILS:'[]'},{TCDC_PRODUCTION_ACCESS_EMAILS:undefined}])
    assert.throws(()=>stagingConfig({...env,...bad}),`${JSON.stringify(bad)}`);
  assert.throws(()=>stagingConfig({...env,TCDC_ENVIRONMENT:'staging',TCDC_RUNTIME:'restricted-staging-v1'}));
});


test('restricted production has the same bounded 24h Access ceiling without changing its identity boundary',async()=>{
 const stages=[];const verify=createStagingBoundary(env,{now:()=>t,fetchKeys:async()=>Response.json({keys:[jwk]}),onDenied:s=>stages.push(s)});
 assert.match(await verify(req(jwt({iat:t-1,exp:t+86399}))),/^access:[a-f0-9]{64}$/);
 assert.equal(await verify(req(jwt({iat:t-1,exp:t+86400}))),null);assert.equal(stages.at(-1),'lifetime');
 assert.equal(await verify(req(jwt({iat:t-86400,exp:t}))),null);assert.equal(stages.at(-1),'lifetime');
 assert.equal(await verify(req(jwt({iat:t-1,exp:t+86399,aud:['d'.repeat(64)]}))),null);assert.equal(stages.at(-1),'audience');
});
