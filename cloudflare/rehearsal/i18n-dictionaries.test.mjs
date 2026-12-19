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
test('localization core exposes only declared locales and an English fallback',()=>{
 const src=readFileSync('tcdc/static/i18n.js','utf8');
 assert.match(src,/LABELS=\{en:'English',fr:'Français',ar:'العربية'\}/);
 assert.match(src,/RTL=new Set\(\['ar'\]\)/);
});
