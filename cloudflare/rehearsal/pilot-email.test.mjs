import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pilotMailer,parsePilotRecipients,PILOT_FROM} from './pilot-email-d1.mjs';
import {configurePilotEmail} from '../../scripts/pilot-email/config.mjs';
import {verifyDestinations} from '../../scripts/pilot-email/verify-destinations.mjs';
import {fileURLToPath} from 'node:url';
const recipient='pilot@example.test',other='other@example.test';
const list=JSON.stringify([recipient]),host='tentaship.uk',access={host,emails:new Set([recipient,other])};
const base={TCDC_RUNTIME:'restricted-production-v1',TCDC_EMAIL_MODE:'cloudflare-pilot',TCDC_EMAIL_FROM:PILOT_FROM,TCDC_PUBLIC_ORIGIN:'https://'+host,TCDC_PILOT_EMAIL_RECIPIENTS:list};
const msg={purpose:'reset_password',token:'a'.repeat(43),expires_at:Math.floor(Date.now()/1000)+600};
test('off by default; no unrestricted or public provider',()=>{
 assert.equal(pilotMailer({},null),undefined);
 for(const bad of [{TCDC_EMAIL_MODE:'cloudflare'},{TCDC_RUNTIME:'public-production-v1'},{TCDC_PUBLIC_ORIGIN:'https://elsewhere.test'},{TCDC_EMAIL_FROM:'x@example.test'},{TCDC_PILOT_EMAIL_RECIPIENTS:JSON.stringify(['outsider@example.test'])}]){
  assert.throws(()=>pilotMailer({...base,EMAIL:{send(){}},...bad},access),/pilot_email_misconfigured/);
 }
});
test('pilot allowlist sends only to approved Access identities; expiry links retain fragment',async()=>{
 const sent=[];const m=pilotMailer({...base,EMAIL:{async send(x){sent.push(x)}}},access);
 assert.deepEqual(await m.send({...msg,to:other}),{delivered:false});
 assert.deepEqual(await m.send({...msg,to:'outsider@example.test'}),{delivered:false});
 assert.deepEqual(await m.send({...msg,to:recipient.toUpperCase()}),{delivered:true});
 assert.equal(sent.length,1);assert.equal(sent[0].to,recipient);assert.equal(sent[0].from,PILOT_FROM);
 assert.match(sent[0].text,/https:\/\/tentaship\.uk\/merchant\/personal#recover=/);
 await m.send({...msg,to:recipient,purpose:'verify_email'});assert.match(sent[1].text,/#verify=/);
});
test('invalid lists are refused without printing addresses',()=>{
 for(const x of ['', 'not-json','[]','{}',JSON.stringify([recipient,recipient]),JSON.stringify([recipient.toUpperCase()]),JSON.stringify(Array.from({length:21},(_,i)=>'p'+i+'@example.test'))])assert.throws(()=>parsePilotRecipients(x),/pilot_email_recipients_invalid/);
});
test('generator remains default off; restricts binding by recipient and sender',()=>{
 const src=fileURLToPath(new URL('../../',import.meta.url));const cfg={vars:{TCDC_RUNTIME:'restricted-production-v1'}};
 assert.equal(configurePilotEmail(cfg,{},src),false);assert.equal(cfg.send_email,undefined);
 assert.equal(configurePilotEmail(cfg,{TCDC_PILOT_EMAIL_ENABLED:'true',TCDC_PILOT_EMAIL_RECIPIENTS:list},src),true);
 assert.deepEqual(cfg.send_email,[{name:'EMAIL',allowed_destination_addresses:[recipient],allowed_sender_addresses:[PILOT_FROM]}]);
 assert.equal(cfg.vars.TCDC_PUBLIC_ORIGIN,'https://'+host);
 assert.throws(()=>configurePilotEmail({vars:{TCDC_RUNTIME:'public-production-v1'}},{TCDC_PILOT_EMAIL_ENABLED:'true',TCDC_PILOT_EMAIL_RECIPIENTS:list},src));
 assert.throws(()=>configurePilotEmail({vars:{TCDC_RUNTIME:'restricted-production-v1'}},{TCDC_PILOT_EMAIL_ENABLED:'true',TCDC_PILOT_EMAIL_RECIPIENTS:list},'/nonexistent'));
});
test('verified destination read checks every configured address, not merely a listed address',async()=>{
 const env={TCDC_PILOT_EMAIL_ENABLED:'true',TCDC_PILOT_EMAIL_RECIPIENTS:list,TCDC_PILOT_EMAIL_READ_TOKEN:'synthetic token'};
 let called=0;
 assert.equal(await verifyDestinations({},()=>{throw Error('unexpected network')}),0);
 const response=(result)=>({ok:true,json:async()=>({success:true,result,result_info:{total_pages:1}})});
 const verifiedOnly=response({recipient_mode:'verified_only'});
 const withDestinations=(r)=>async url=>{if(url.endsWith('/limits'))return verifiedOnly;called++;assert.match(url,/verified=true/);return response(r);};
 assert.equal(await verifyDestinations(env,withDestinations([{email:recipient,verified:'2026-01-01T00:00:00Z'}])),1);
 assert.equal(called,1);
 for(const r of [[{email:recipient,verified:null}],[{email:other,verified:'2026-01-01T00:00:00Z'}]])await assert.rejects(verifyDestinations(env,withDestinations(r)),/unverified_destination/);
 await assert.rejects(verifyDestinations(env,async()=>({ok:false})),/limits_read_failed/);
 await assert.rejects(verifyDestinations(env,async()=>response({recipient_mode:'any'})),/not_verified_only/);
});
