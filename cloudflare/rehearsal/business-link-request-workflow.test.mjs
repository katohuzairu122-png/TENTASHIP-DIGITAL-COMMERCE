// Actual source-function execution with small DOM doubles; not browser acceptance.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {renderMenuPage} from './menu-page-d1.mjs';
const menu=fs.readFileSync(new URL('../../tcdc/static/commerce.js',import.meta.url),'utf8');
const request=fs.readFileSync(new URL('../../tcdc/static/requests.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../../tcdc/static/requests.html',import.meta.url),'utf8');
const cat='a'.repeat(32),branch='b'.repeat(32),rid='c'.repeat(32),entry='d'.repeat(32),id='e'.repeat(32);
const data={version:1,modes:['quote','appointment'],branches:[{id:branch}],entries:[{id:entry}],resources:[{id:rid,kind:'appointment',branch_id:branch}]};
function linkFixture(kind='shop',order=false){
 const link={hidden:true,textContent:'',href:'',primary:false,classList:{toggle(_k,on){link.primary=on;}},removeAttribute(){link.href='';}};
 const ctx={root:{dataset:{kind}},cat,$:id=>id==='order-now'?(order?{}:null):link,document:{querySelector:()=>order?{}:null}};
 vm.createContext(ctx);vm.runInContext(menu.slice(menu.indexOf(' function requestEntry(c)'),menu.indexOf(' let configPending=null;'))+'\nthis.render=requestEntry;',ctx);
 return {link,render:ctx.render};
}
test('header CTA is hidden until capability confirmed, routes to existing request page, no auto-submit',()=>{
 const h=renderMenuPage({snap:{id:cat,version:1,name:'Sample',entries:[],groups:[]},kind:'shop',id});
 assert.match(h,/<a id="store-request-action" class="store-request-action" hidden><\/a>/);
 const f=linkFixture();f.render(null);assert.equal(f.link.hidden,true);assert.equal(f.link.href,'');
 f.render({...data,modes:['appointment']});assert.equal(f.link.textContent,'Book now');assert.equal(f.link.href,'/requests/store/'+cat+'#mode=appointment');assert.equal(f.link.primary,true);
 f.render({...data,modes:['quote']});assert.equal(f.link.href,'/requests/store/'+cat+'#mode=quote');assert.equal(f.link.textContent,'Request quotation');
 f.render(data);assert.equal(f.link.textContent,'Booking and quotations');assert.equal(f.link.href,'/requests/store/'+cat);
 f.render({...data,modes:['appointment'],resources:[]});assert.equal(f.link.hidden,true);assert.equal(f.link.href,'');
 const q=linkFixture('q');q.render(data);assert.equal(q.link.hidden,true);
 const mixed=linkFixture('shop',true);mixed.render(data);assert.equal(mixed.link.primary,false);
 assert.match(request,/if\(catalogue\.modes\.includes\(requested\)\)\$\('mode'\)\.value=requested/);
 assert.match(html,/id="request-back-menu"/);
});
test('request mode list refuses non-configured booking or empty branch/entry paths',()=>{
 const ctx={};vm.createContext(ctx);vm.runInContext(request.slice(request.indexOf('function availableRequestModes'),request.indexOf('function options'))+'this.available=availableRequestModes;this.branches=eligibleBranches;',ctx);
 assert.deepEqual([...ctx.available(data)],['quote','appointment']);
 assert.deepEqual([...ctx.available({...data,resources:[]})],['quote']);
 assert.deepEqual([...ctx.available({...data,entries:[],branches:[]})],[]);
 assert.deepEqual([...ctx.available({...data,modes:['product'],entries:[{kind:'service'}]})],[]);
 assert.deepEqual([...ctx.available({...data,modes:['product'],entries:[{kind:'product'}]})],['product']);
 const multiple={...data,branches:[{id:'unavailable'},{id:branch}]};
 assert.deepEqual([...ctx.branches(multiple,'appointment')].map(b=>b.id),[branch]);
 assert.equal(ctx.branches(multiple,'quote').length,2);
});
function workflow(){
 const values={mode:'quote',branch,entry,variant:'',quantity:'2',requirements:'Test', 'contract-lines':'',resource:rid,start:'2030-01-01T10:00',end:'2030-01-01T11:00','capacity-units':'1','mobile-address':'','mobile-phone':''};
 const controls=new Map();for(const [name,value] of Object.entries(values))controls.set(name,{value});
 const $=n=>{if(!controls.has(n))controls.set(n,{value:'',hidden:false,disabled:false});const x=controls.get(n);x.focus=()=>{x.focused=true};x.reset=()=>{x.resetCalled=true};return x;};
 $('capacity-fields').hidden=true;$('mobile-fields').hidden=true;$('retry-request').hidden=true;$('another-request').hidden=true;
 const calls=[],saved=[],statuses=[],response=[];let allow=true,random=0;
 const ctx={$,L:s=>s,TCDC_I18N:{errorText:e=>e.message},catalogue:data,api:'/api/v1/public/commerce/store/'+cat+'/requests',pending:null,requestPosting:false,requestFinished:false,confirm:()=>allow,crypto:{getRandomValues:a=>(a.fill(++random),a)},
 call:async(path,method,payload)=>{calls.push(JSON.parse(JSON.stringify({path,method,payload})));const next=response.shift();if(next instanceof Error)throw next;return next||{id};},
 keep:(a,b)=>saved.push([a,b]),resetTracking(){},track:async()=>{statuses.push('tracked')},update(){}};
 vm.createContext(ctx);vm.runInContext(request.slice(request.indexOf("$('form').onsubmit="),request.indexOf('// Customer-facing "My requests"')),ctx);
 return {ctx,$,calls,saved,statuses,response,submit:()=> $('form').onsubmit({preventDefault(){}}),allow:v=>{allow=v;}};
}
test('request review, completion and deliberate restart prevent duplicate submit',async()=>{
 const f=workflow();f.allow(false);await f.submit();assert.equal(f.calls.length,0);
 f.allow(true);await f.submit();assert.equal(f.calls.length,1);assert.match(f.calls[0].payload.request_token,/^[0-9a-f]{64}$/);
 assert.equal(f.$('form').hidden,true);assert.equal(f.$('another-request').hidden,false);assert.equal(f.saved.length,1);
 await f.submit();assert.equal(f.calls.length,1);
 f.$('another-request').onclick();assert.equal(f.$('form').hidden,false);assert.equal(f.$('mode').focused,true);
 await f.submit();assert.equal(f.calls.length,2);assert.notEqual(f.calls[0].payload.request_token,f.calls[1].payload.request_token);
});
test('ambiguous first submit retains exact request key/payload even if retry is throttled',async()=>{
 const f=workflow();f.response.push(Error('network_unreachable'));await f.submit();assert.equal(f.$('retry-request').hidden,false);
 f.$('quantity').value='3';await f.submit();assert.equal(f.calls.length,1);
 const throttle=Object.assign(Error('rate_limited'),{status:429});f.response.push(throttle);await f.$('retry-request').onclick();
 assert.deepEqual(f.calls[0].payload,f.calls[1].payload);assert.equal(f.$('retry-request').hidden,false);
 await f.$('retry-request').onclick();assert.deepEqual(f.calls[0].payload,f.calls[2].payload);assert.equal(f.saved.length,1);
});
test('definitive first rejection permits correction, but invalid booking cannot be sent',async()=>{
 const f=workflow();f.response.push(Object.assign(Error('invalid_request'),{status:400}));await f.submit();
 assert.equal(f.$('retry-request').hidden,true);f.$('quantity').value='4';await f.submit();assert.equal(f.calls.length,2);assert.notEqual(f.calls[0].payload.request_token,f.calls[1].payload.request_token);
 const b=workflow();b.$('mode').value='appointment';b.$('end').value='2029-01-01T10:00';await b.submit();assert.equal(b.calls.length,0);
});
