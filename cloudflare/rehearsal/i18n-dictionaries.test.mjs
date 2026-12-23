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
function loadI18n(lang='en'){
 const store={};const ctx={window:{},navigator:{language:lang},localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v;}},document:{readyState:'complete',documentElement:{},querySelectorAll:()=>[],addEventListener(){}}};
 ctx.window.TCDC_I18N=undefined;vm.createContext(ctx);
 vm.runInContext(readFileSync('tcdc/static/i18n.js','utf8'),ctx);
 const api=ctx.window.TCDC_I18N;ctx.TCDC_I18N=api;
 vm.runInContext(readFileSync('tcdc/static/i18n-messages.js','utf8'),ctx);
 return api;
}
test('message catalogue: complete rows, placeholder parity, no markup, unique sources',()=>{
 const rows=[],errors=[],words=[];const ctx={TCDC_I18N:{messages:r=>rows.push(...r),errorMessages:r=>errors.push(...r),stateWords:r=>words.push(...r)}};
 vm.runInNewContext(readFileSync('tcdc/static/i18n-messages.js','utf8'),ctx);
 assert.ok(rows.length>250&&errors.length>=75&&words.length>=15);
 const seen=new Set(),ph=s=>(s.match(/\{\w+\}/g)||[]).sort().join();
 for(const [en,fr,ar] of rows){assert.ok(!seen.has(en),'duplicate '+en);seen.add(en);for(const t of [fr,ar]){assert.ok(typeof t==='string'&&t.trim().length>0,en);assert.ok(!/[<>]/.test(t),en);assert.equal(ph(t),ph(en),en);}}
 for(const [code,en,fr,ar] of errors){assert.match(code,/^[a-z][a-z0-9_]*$/);for(const t of [en,fr,ar])assert.ok(t.trim()&&!/[<>]/.test(t),code);}
 // Every server error code that the Worker maps to a client-visible status and that a merchant or guest can
 // trigger from the localized pages is either translated or deliberately reported below as a gap.
 const core=readFileSync('cloudflare/rehearsal/application-core-d1.mjs','utf8'),svc=readFileSync('cloudflare/rehearsal/service-schedule-d1.mjs','utf8');
 const translated=new Set(errors.map(e=>e[0]));
 for(const code of ['invalid_service_rule','invalid_closed_dates','invalid_walkin_action','service_rule_unavailable_or_stale','service_rule_required','service_mode_restricted','service_duration_restricted','ambiguous_service_time','outside_service_window','service_unavailable','walkin_unavailable_or_stale','walkin_transition_not_allowed','booking_unavailable_or_stale','reschedule_unavailable_or_stale','stale_revision','authentication_required'])assert.ok(translated.has(code),'untranslated service/auth code '+code);
 // New service error codes thrown by the module are all mapped to a status by the core.
 for(const [,code] of svc.matchAll(/need\([^;]*?,'([a-z_]+)'\)/g))assert.ok(core.includes("'"+code+"'")||['invalid_reference','invalid_request','invalid_revision','not_found','invalid_timezone'].includes(code),'unmapped '+code);
});
test('every literal wrapped for translation in the pages resolves in the catalogue',()=>{
 const rows=[];vm.runInNewContext(readFileSync('tcdc/static/i18n-messages.js','utf8'),{TCDC_I18N:{messages:r=>rows.push(...r),errorMessages(){},stateWords(){}}});
 const known=new Set(rows.map(r=>r[0]));
 for(const file of ['pcom-identity.js','requests.js']){
  const src=readFileSync('tcdc/static/'+file,'utf8'),used=[...src.matchAll(/\bL\('((?:[^'\\\n]|\\.)*)'\)/g)].map(m=>m[1].replace(/\\'/g,"'"));
  assert.ok(used.length>=20,file);
  for(const u of used)assert.ok(known.has(u),file+' wraps an unknown string: '+u);
 }
});
test('tr/trc/errorText: exact, prefix and composite translation with English fallback',()=>{
 const en=loadI18n('en');assert.equal(en.tr('Save'),'Save');assert.equal(en.errorText('stale_revision'),'This record changed. Refresh and retry.');
 const fr=loadI18n('fr');
 assert.equal(fr.locale,'fr');
 assert.equal(fr.tr('Save'),'Enregistrer');
 assert.equal(fr.tr('Order ')+'ab12','Commande ab12');
 assert.equal(fr.tr('Order ab12'),'Commande ab12','prefix match keeps the identifier');
 assert.equal(fr.trc('Order ab12 · submitted'),'Commande ab12 · soumis');
 assert.equal(fr.tr('A merchant product named Orders'),'A merchant product named Orders','unknown text and merchant data are never rewritten');
 assert.equal(fr.tr('Unknown text'),'Unknown text');
 assert.equal(fr.errorText('outside_service_window'),"Cet horaire est hors des heures d'ouverture du service.");
 assert.equal(fr.errorText(Error('totally_unknown_code')),'La demande n\'a pas pu être traitée.');
 assert.equal(fr.tr('Enter a valid {currency} amount with at most {digits} decimal places',{currency:'UGX',digits:0}),'Saisissez un montant valide en UGX avec au plus 0 décimales');
 const ar=loadI18n('ar');ar.setLocale('ar');assert.equal(ar.direction,'rtl');assert.equal(ar.tr('Save'),'حفظ');assert.equal(ar.trc('Appointment 1 · confirmed'),'الموعد 1 · مؤكد');
});
