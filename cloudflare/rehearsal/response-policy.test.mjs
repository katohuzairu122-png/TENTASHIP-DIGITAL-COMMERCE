import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cacheControlFor,ASSET_MAX_AGE_SECONDS} from '../response-policy.mjs';
test('only static application assets get a short private cache; everything else stays no-store',()=>{
 const asset='private, max-age='+ASSET_MAX_AGE_SECONDS;
 assert.equal(cacheControlFor('GET','/assets/storefront.css',200,'text/css'),asset);
 assert.equal(cacheControlFor('GET','/assets/customer-shell.js',200,'text/javascript; charset=utf-8'),asset);
 assert.equal(cacheControlFor('GET','/assets/app-192.png',200,'image/png'),asset);
 for(const [m,p,st,ct] of [
  ['GET','/discover',200,'text/html; charset=utf-8'],['GET','/merchant/personal',200,'text/html'],['GET','/api/v1/health',200,'application/json'],
  ['GET','/assets/storefront.css',403,'text/css'],['GET','/assets/storefront.css',304,'text/css'],['POST','/assets/storefront.css',200,'text/css'],['HEAD','/assets/storefront.css',200,'text/css'],
  ['GET','/assets/x.html',200,'text/html'],['GET','/api/v1/public/orders/abc/receipt',200,'text/css'],['GET','/media/x',200,'image/png'],
  ['GET','/assets/../api/v1/me',200,'text/css'],['GET','/assets/storefront.css',200,undefined],['GET',undefined,200,'text/css']
 ])assert.equal(cacheControlFor(m,p,st,ct),'no-store',`${m} ${p} ${st} ${ct}`);
});
import {relabelStatic,environmentOf} from '../response-policy.mjs';
import {readFileSync} from 'node:fs';
const enc=s=>new TextEncoder().encode(s),dec=b=>new TextDecoder().decode(b);
const STATIC='tcdc/static/';
test('staging pages say staging, never local development, in English, French and Arabic; the badge stays',()=>{
 const shell=dec(relabelStatic('i18n-shell.js',readFileSync(STATIC+'i18n-shell.js'),'staging'));
 assert.match(shell,/Staging environment\. Use fictional/);assert.match(shell,/Environnement de test \(staging\)/);assert.match(shell,/بيئة اختبار \(staging\)/);
 assert.doesNotMatch(shell,/Local development|Développement local|للتطوير المحلي/);
 const disc=dec(relabelStatic('discovery.html',readFileSync(STATIC+'discovery.html'),'staging'));
 assert.match(disc,/Staging environment\. Payments/);assert.doesNotMatch(disc,/Local development/);assert.match(disc,/STAGING \/ TEST/);
 const plat=dec(relabelStatic('platform.js',readFileSync(STATIC+'platform.js'),'staging'));assert.match(plat,/Staging review only\./);assert.doesNotMatch(plat,/Synthetic local review/);
});
test('production never shows the staging badge or development notes, for every static page and script, and fails closed on a leak',()=>{
 // Exactly the files the Worker can serve (its own allow-list); the Python-only legacy consoles are never reachable there.
 const served=[...readFileSync('cloudflare/worker.mjs','utf8').match(/const allowed=new Set\(\[(.*?)\]\)/)[1].matchAll(/'([^']+)'/g)].map(m=>m[1]);
 assert.ok(served.length>=25&&served.includes('discovery.html')&&served.includes('i18n-shell.js'));
 for(const f of served.filter(f=>/\.(html|js)$/.test(f))){
  const out=dec(relabelStatic(f,readFileSync(STATIC+f),'production'));
  assert.doesNotMatch(out,/STAGING \/ TEST|Local development|Synthetic local|Local synthetic/,f);
 }
 assert.throws(()=>relabelStatic('x.html',enc('<p>Local synthetic images only.</p>'),'production'),/environment_label_leak/);
 assert.throws(()=>relabelStatic('x.js',enc('"Synthetic local review only"'),'production').toString().length&&relabelStatic('y.js',enc('Local development kit'),'production'),/environment_label_leak/);
});
test('local runs and non-text files are untouched; environment is taken from the Worker binding only',()=>{
 const bytes=enc('Local development only. Use fictional account and contact information.');
 assert.equal(relabelStatic('a.html',bytes,'local'),bytes);
 const png=new Uint8Array([137,80,78,71]);assert.equal(relabelStatic('app-192.png',png,'production'),png);
 assert.equal(environmentOf({TCDC_ENVIRONMENT:'staging'}),'staging');assert.equal(environmentOf({TCDC_ENVIRONMENT:'production'}),'production');assert.equal(environmentOf({}),'local');
});
