import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {installCustody} from './staging-custody-install.mjs';
import {fingerprint} from './staging-custody.mjs';
const old='fb88fb58-1bb5-4095-aef2-b4dd53e7a351',next='10000000-0000-4000-8000-000000000001',dep='bdb91bd8-8b61-422c-8280-d3e32c9f43b0',newDep='10000000-0000-4000-8000-000000000002',tester='synthetic-tester@example.invalid';
function mock(key,mode='active'){
 let writes=0,changed=false;
 const bindings=[{name:'ASSETS',type:'assets'},{name:'DB',type:'d1',database_id:'124c227f-2cd6-4373-b02d-cc5f5eafe50e'},{name:'MEDIA',type:'r2_bucket',bucket_name:'tentaship-commerce-media-staging'},...[['TCDC_ACCESS_AUD','aud'],['TCDC_ACCESS_ISSUER','issuer'],['TCDC_ENVIRONMENT','staging'],['TCDC_EXPIRY_ENABLED','0'],['TCDC_NAMESPACE','namespace'],['TCDC_RUNTIME','restricted-staging-v1'],['TCDC_STAGING_HOST','commerce-staging.tentaship.com']].map(([name,text])=>({name,type:'plain_text',text})),...['TCDC_MFA_CUSTODY','TCDC_STAGING_ACCESS_EMAILS'].map(name=>({name,type:'secret_text'}))];
 const version=id=>({id,number:id===old?9:10,resources:{script:{etag:'c8373849501007c08a9a82565d54baaf14a5688f92fb2468d0db6e55d257b79e'},bindings:structuredClone(bindings),script_runtime:{assets:{html_handling:'none',serve_directly:false,raw_run_worker_first:true,base_path:'/'},compatibility_date:'2025-04-01',compatibility_flags:['nodejs_compat'],usage_model:'standard'}}});
 const api=async(method,path,body)=>{
  if(method==='PUT'){
   writes++;assert.equal(writes,1);assert.match(path,/\/workers\/scripts\/tentaship-commerce-staging\/secrets$/);
   assert.equal(body.name,'TCDC_MFA_CUSTODY');assert.equal(body.type,'secret_text');assert.ok(timingEqual(body.text,key.toString('hex')));
   changed=true;if(mode==='ambiguous')throw Error('synthetic timeout');return {name:body.name,type:body.type};
  }
  if(method==='POST'){
   assert.match(path,/\/d1\/database\/124c227f-2cd6-4373-b02d-cc5f5eafe50e\/query$/);
   assert.match(body.sql,/^(SELECT |PRAGMA foreign_key_check$)/);
   if(body.sql.startsWith('PRAGMA'))return [{success:true,results:[]}];
   const row=Object.fromEntries([...body.sql.matchAll(/ AS ([a-z_]+)/g)].map(m=>[m[1],0]));
   row.migrations=33;if(mode==='factor')row.institutional_mfa_factors=1;
   return [{success:true,results:[row]}];
  }
  assert.equal(method,'GET');
  if(mode==='pre_branding'&&path.endsWith('/deployments'))return {deployments:[{id:'8f68bca4-73e3-4b78-a13b-30ec57a69f5b',versions:[{version_id:'e5cdd1c5-26ce-4e73-a0bc-4b88c58a0175',percentage:100}]}]};
  if(mode==='pre_branding'&&path.endsWith('/versions'))return {items:[{id:'e5cdd1c5-26ce-4e73-a0bc-4b88c58a0175',number:7}]};
  if(mode==='pre_refinement'&&path.endsWith('/deployments'))return {deployments:[{id:'3bb0be93-0e9a-4d0c-bc70-2ce8400e233d',versions:[{version_id:'08269755-4969-4ce2-9c1f-f35876472424',percentage:100}]}]};
  if(mode==='pre_refinement'&&path.endsWith('/versions'))return {items:[{id:'08269755-4969-4ce2-9c1f-f35876472424',number:8}]};
  if(path.endsWith('/deployments'))return {deployments:[{id:changed&&mode!=='uploaded'?newDep:dep,versions:[{version_id:changed&&mode!=='uploaded'?next:old,percentage:100}]}]};
  if(path.endsWith('/versions'))return {items:[{id:changed||mode==='stale'?next:old,number:changed||mode==='stale'?10:9}]};
  if(path.includes('/versions/')){const v=version(path.split('/').at(-1));if(changed&&mode==='changed_bindings')v.resources.bindings.find(b=>b.name==='TCDC_EXPIRY_ENABLED').text='1';return v;}
  if(path.endsWith('/subdomain'))return {enabled:mode==='alternate',previews_enabled:false};
  if(path.endsWith('/schedules'))return {schedules:[]};
  if(path.endsWith('/policies'))return [{id:'41924e07-6331-4142-9827-7cd135f1d743',decision:'allow',include:[{email:{email:mode==='tester_changed'?'someone@example.invalid':tester}}],exclude:[],require:[]}];
  if(path.endsWith('/6e675103-7ffd-41db-a607-7059c07f9687'))return {type:'self_hosted',domain:'commerce-staging.tentaship.com',session_duration:'1h'};
  if(path.includes('/workers/domains?'))return [{hostname:'commerce-staging.tentaship.com',service:'tentaship-commerce-staging'}];
  if(path.endsWith('/secrets'))return bindings.filter(b=>b.type==='secret_text');
  throw Error('unexpected fixture request');
 };
 return {api,writes:()=>writes};
}
// Avoid printing the synthetic secret on assertion failures.
function timingEqual(a,b){return a===b;}
test('one exact scoped PUT with matching recovered key; active and inactive results',async()=>{
 const key=randomBytes(32),id=fingerprint(key);
 try{for(const mode of ['active','uploaded']){const m=mock(key,mode);const r=await installCustody(m.api,key,tester,id);assert.equal(m.writes(),1);assert.deepEqual(r,{status:mode==='active'?'REPLACEMENT_ACTIVE':'UPLOADED_NOT_ACTIVE',fingerprint:id,version:next,deployment:mode==='active'?newDep:dep});}}
 finally{key.fill(0);}
});
test('preflight refuses institutional records, changed owner, version or alternate URLs; zero mutations',async()=>{
 const key=randomBytes(32),id=fingerprint(key);
 try{for(const mode of ['factor','tester_changed','stale','alternate','pre_branding','pre_refinement']){const m=mock(key,mode);await assert.rejects(installCustody(m.api,key,tester,id),/staging_/);assert.equal(m.writes(),0);}
 const m=mock(key);await assert.rejects(installCustody(m.api,key,tester,'0'.repeat(32)),/recovered_key_or_tester_invalid/);assert.equal(m.writes(),0);}
 finally{key.fill(0);}
});
test('ambiguous API result or unexpected post-install binding halts without retries',async()=>{
 const key=randomBytes(32),id=fingerprint(key);
 try{for(const mode of ['ambiguous','changed_bindings']){const m=mock(key,mode);await assert.rejects(installCustody(m.api,key,tester,id),/installation_outcome_uncertain_do_not_retry/);assert.equal(m.writes(),1);}}
 finally{key.fill(0);}
});
