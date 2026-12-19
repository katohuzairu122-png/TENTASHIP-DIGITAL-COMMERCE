// Dictionary parity: every locale defines exactly the English keys with identical placeholders. Does not assess translation quality.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
test('attendance dictionaries have key and placeholder parity and no markup',()=>{
 const regs={};const ctx={TCDC_I18N:{register:(ns,d)=>{regs[ns]=d;}}};
 vm.runInNewContext(readFileSync('tcdc/static/i18n-attendance.js','utf8'),ctx);
 const d=regs.att,keys=Object.keys(d.en).sort(),ph=s=>(s.match(/\{\w+\}/g)||[]).sort().join();
 assert.ok(keys.length>60);
 for(const l of ['fr','ar']){
  assert.deepEqual(Object.keys(d[l]).sort(),keys,l);
  for(const k of keys){assert.equal(ph(d[l][k]),ph(d.en[k]),l+'.'+k);assert.ok(d[l][k].trim().length>0,l+'.'+k);assert.ok(!/[<>]/.test(d[l][k]),l+'.'+k);}
 }
});
test('shell and tracking dictionaries have parity and every data-i18n key in the pages resolves',()=>{
 const regs={};const ctx={TCDC_I18N:{register:(ns,d)=>{regs[ns]=d;}}};
 vm.runInNewContext(readFileSync('tcdc/static/i18n-shell.js','utf8'),ctx);
 const ph=s=>(s.match(/\{\w+\}/g)||[]).sort().join();
 for(const ns of ['shell','track']){
  const d=regs[ns],keys=Object.keys(d.en).sort();
  for(const l of ['fr','ar']){assert.deepEqual(Object.keys(d[l]).sort(),keys,ns+'.'+l);for(const k of keys){assert.equal(ph(d[l][k]),ph(d.en[k]),ns+l+k);assert.ok(d[l][k].trim()&&!/[<>]/.test(d[l][k]),ns+l+k);}}
 }
 for(const [file,ns] of [['pcom-identity.html','shell'],['requests.html','track']]){
  const html=readFileSync('tcdc/static/'+file,'utf8'),used=[...html.matchAll(/data-i18n="(\w+)\.([^"]+)"/g)];
  assert.ok(used.length>25,file);
  for(const [,n,k] of used)assert.ok(regs[n]&&regs[n].en[k]!==undefined,file+' missing '+n+'.'+k);
 }
});
test('localization core exposes only declared locales and an English fallback',()=>{
 const src=readFileSync('tcdc/static/i18n.js','utf8');
 assert.match(src,/LABELS=\{en:'English',fr:'Français',ar:'العربية'\}/);
 assert.match(src,/RTL=new Set\(\['ar'\]\)/);
});
