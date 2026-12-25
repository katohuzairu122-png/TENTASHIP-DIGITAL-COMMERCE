import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createD1Application} from './application-d1.mjs';
test('installable-app assets are served, network-only and carry no private data',async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'pwa'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=> 'pwa'});
 const get=p=>app(new Request('http://127.0.0.1'+p));
 const man=await get('/app.webmanifest');assert.equal(man.status,200);assert.match(man.headers.get('content-type'),/manifest\+json/);
 const m=await man.json();assert.equal(m.display,'standalone');assert.equal(m.scope,'/');assert.equal(m.start_url,'/discover');assert.ok(m.icons.length>=2);
 for(const i of m.icons){const r=await get(i.src);assert.equal(r.status,200,i.src);assert.equal(r.headers.get('content-type'),'image/png');const b=Buffer.from(await r.arrayBuffer());assert.equal(b.readUInt32BE(16),Number(i.sizes.split('x')[0]),'PNG width matches manifest '+i.src);}
 const sw=await get('/app-sw.js');assert.equal(sw.status,200);assert.match(sw.headers.get('content-type'),/javascript/);
 const code=await sw.text();
 assert.ok(!/caches\.|CacheStorage|indexedDB|localStorage|Authorization|cookie/i.test(code),'service worker keeps no cache or private data');
 assert.match(code,/fetch\(event\.request\)/);
 assert.equal((await get('/assets/app-install.js')).status,200);
 // guest and merchant shells that register the worker must also declare the manifest; the worker never registers inside a frame
 for(const f of ['discovery.html','track.html','finance.html','requests.html','pcom-identity.html']){const h=readFileSync('tcdc/static/'+f,'utf8');assert.match(h,/rel="manifest" href="\/app\.webmanifest"/,f);assert.match(h,/app-install\.js/,f);}
 assert.match(readFileSync('tcdc/static/app-install.js','utf8'),/window\.top === window\.self/);
 // the Worker allow-list serves exactly the files present in the repository's static directory it names
 const w=readFileSync('cloudflare/worker.mjs','utf8'),allowed=[...w.match(/const allowed=new Set\(\[(.*?)\]\)/)[1].matchAll(/'([^']+)'/g)].map(x=>x[1]),files=new Set(readdirSync('tcdc/static'));
 for(const f of allowed)assert.ok(files.has(f),'missing static file '+f);
 assert.equal(allowed.length,33);
});
