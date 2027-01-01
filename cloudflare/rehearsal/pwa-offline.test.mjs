// MIGRATION-R01 correction 5: the service worker stores nothing, updates immediately and shows a static notice when offline.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
function load(){
  const h={},calls=[];const self={location:{origin:'https://tentaship.uk'},addEventListener:(t,f)=>{h[t]=f;},skipWaiting:()=>{calls.push('skip');return Promise.resolve();},clients:{claim:()=>{calls.push('claim');return Promise.resolve();}}};
  vm.runInNewContext(readFileSync('tcdc/static/app-sw.js','utf8'),{self,URL,Response,fetch:()=>Promise.reject(new Error('offline'))});
  return {h,calls};
}
const ev=(url,mode='navigate',method='GET')=>{let p;return {request:{url,mode,method},respondWith:x=>{p=x;},waitUntil:x=>{p=x;},get p(){return p;}};};
test('offline navigation returns a static no-store notice; other requests and origins are untouched',async()=>{
  const {h,calls}=load();
  const e=ev('https://tentaship.uk/discover');h.fetch(e);const r=await e.p;
  assert.equal(r.status,503);assert.equal(r.headers.get('cache-control'),'no-store');assert.match(await r.text(),/You are offline/);
  for(const x of [ev('https://tentaship.uk/api/v1/x','cors'),ev('https://tentaship.uk/discover','navigate','POST'),ev('https://other.example/','navigate')]){h.fetch(x);assert.equal(x.p,undefined);}
  const i=ev('x');h.install(i);await i.p;const a=ev('x');h.activate(a);await a.p;assert.deepEqual(calls,['skip','claim'],'updates take effect on the next load');
});

test('push shows one fixed generic notice with no order data, and a tap opens My orders',async()=>{
  const h={},shown=[],opened=[];const self={location:{origin:'https://tentaship.uk'},addEventListener:(t,f)=>{h[t]=f;},skipWaiting(){},clients:{claim(){},openWindow:u=>{opened.push(u);return Promise.resolve();}},registration:{showNotification:(t,o)=>{shown.push([t,o]);return Promise.resolve();}}};
  vm.runInNewContext(readFileSync('tcdc/static/app-sw.js','utf8'),{self,URL,Response,fetch:()=>Promise.reject(new Error('offline'))});
  let p;h.push({data:{text:()=>'SECRET ORDER DATA'},waitUntil:x=>{p=x;}});await p;
  assert.equal(shown.length,1);assert.equal(shown[0][0],'Tentaship Commerce');assert.equal(shown[0][1].body,'One of your orders has an update.');assert.ok(!JSON.stringify(shown).includes('SECRET'),'push data is never shown or stored');
  let closed=false;h.notificationclick({notification:{close:()=>{closed=true;}},waitUntil:x=>{p=x;}});await p;assert.ok(closed);assert.deepEqual(opened,['/track-order']);
});
