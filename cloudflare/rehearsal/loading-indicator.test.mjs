// TCDC R04A: execute the actual shared loader wrapper from every surface using a deterministic clock.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=name=>readFileSync(new URL('../../tcdc/static/'+name,import.meta.url),'utf8');
const wrapper=name=>{const s=source(name),start=s.indexOf('(()=>{if(window.tcdcLoader');assert.ok(start>=0,name);return s.slice(start,s.indexOf('})();',start)+5);};
function fixture(name){
 const pending=[],timers=new Map(),boxes=[];let t=0,id=0,syncError=false;
 const element=()=>({hidden:false,children:[],setAttribute(){},append(x){this.children.push(x);}});
 const document={querySelector:()=>({cloneNode:element}),createElement:element,body:{append(box){boxes.push(box);}}};
 const window={fetch(){if(syncError)throw Error('synthetic sync failure');return new Promise((resolve,reject)=>pending.push({resolve,reject}));}};
 const ctx=vm.createContext({window,document,setTimeout(fn,ms){timers.set(++id,{fn,at:t+ms});return id;},clearTimeout(i){timers.delete(i);}});
 vm.runInContext(wrapper(name),ctx);
 const tick=ms=>{t+=ms;for(const [i,timer] of [...timers])if(timer.at<=t){timers.delete(i);timer.fn();}};
 return {window,pending,boxes,timers,tick,rerun:()=>vm.runInContext(wrapper(name),ctx),syncError:()=>{syncError=true;}};
}
for(const name of ['app-install.js','platform.js','governance.js']){
 test(name+' same 250ms threshold, no fast-request flash, static on settlement',async()=>{
  const f=fixture(name);let p=f.window.fetch('/fast');f.tick(249);assert.equal(f.boxes.length,0);f.pending.shift().resolve('ok');assert.equal(await p,'ok');f.tick(1000);assert.equal(f.boxes.length,0);
  p=f.window.fetch('/slow');f.tick(249);assert.equal(f.boxes.length,0);f.tick(1);assert.equal(f.boxes.length,1);assert.equal(f.boxes[0].hidden,false);f.pending.shift().resolve('ok');await p;assert.equal(f.boxes[0].hidden,true);assert.equal(f.timers.size,0);
 });
 test(name+' overlapping requests, abort, rejection, synchronous errors, background refresh',async()=>{
  const f=fixture(name);const original=f.window.fetch;f.rerun();assert.equal(f.window.fetch,original,'not wrapped twice');
  const a=f.window.fetch('/a'),b=f.window.fetch('/b');f.tick(250);assert.equal(f.boxes[0].hidden,false);f.pending.shift().resolve(1);await a;assert.equal(f.boxes[0].hidden,false);
  const rejected=assert.rejects(b,/abort/);f.pending.shift().reject(Error('abort'));await rejected;assert.equal(f.boxes[0].hidden,true);
  const bg=f.window.fetch('/approval',{tcdcBackground:true});f.tick(1000);assert.equal(f.boxes[0].hidden,true);f.pending.shift().resolve('ok');assert.equal(await bg,'ok');
  f.syncError();assert.throws(()=>f.window.fetch('/sync'),/synthetic sync failure/);f.tick(1000);assert.equal(f.boxes[0].hidden,true);assert.equal(f.timers.size,0);
 });
}
test('all motion belongs to inner dots only, and respects reduced motion',()=>{
 const css=source('storefront.css');assert.doesNotMatch(css,/basket-heartbeat|tcdc-pulse/);
 assert.match(css,/\.tcdc-loader svg,\.tcdc-loader svg \*\{animation:none;transform:none\}/);
 assert.match(css,/\.tcdc-loader:not\(\[hidden\]\) svg circle\[r="17"\]\{[^}]*animation:tcdc-orbit/);
 assert.match(css,/prefers-reduced-motion:reduce\)\{\.tcdc-loader svg,\.tcdc-loader svg \*\{animation:none!important\}/);
});
