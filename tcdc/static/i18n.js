// Worker-native localization infrastructure (shared by Commerce pages; no external assets).
// Modules register { en, fr, ar } dictionaries under a namespace. English is the mandatory fallback.
// Translations are provisional and unreviewed by native speakers; only registered modules are localized.
(()=>{
 'use strict';
 const RTL=new Set(['ar']),LABELS={en:'English',fr:'Français',ar:'العربية'},KEY='tcdc.locale',reg={},listeners=[];
 let locale='en';
 const supported=()=>Object.keys(LABELS);
 function stored(){try{return localStorage.getItem(KEY);}catch{return null;}}
 function save(v){try{localStorage.setItem(KEY,v);}catch{/* preference only; ignore */}}
 function detect(){const s=stored();if(supported().includes(s))return s;const n=(navigator.language||'en').slice(0,2).toLowerCase();return supported().includes(n)?n:'en';}
 function apply(){document.documentElement.lang=locale;document.documentElement.dir=RTL.has(locale)?'rtl':'ltr';}
 function register(ns,dict){for(const l of Object.keys(dict)){if(!supported().includes(l))throw Error('unsupported_locale');reg[l]=reg[l]||{};for(const [k,v] of Object.entries(dict[l]))reg[l][ns+'.'+k]=v;}}
 function t(key,vars){
  let s=(reg[locale]&&reg[locale][key])??(reg.en&&reg.en[key])??key;
  if(vars)s=s.replace(/\{(\w+)\}/g,(m,n)=>n in vars?String(vars[n]):m);
  return s;
 }

 // Message catalogue: English literal -> translation. Exact match first, then longest prefix
 // (keys ending in a space, colon or parenthesis), then ' \u00b7 '-separated fragments. Unknown text falls back to English.
 const msg={fr:{},ar:{}},errs={fr:{},ar:{}},errEn={},words={fr:{},ar:{}};let prefixes=null;
 function messages(rows){for(const [en,fr,ar] of rows){msg.fr[en]=fr;msg.ar[en]=ar;}prefixes=null;}
 function errorMessages(rows){for(const [code,en,fr,ar] of rows){errEn[code]=en;errs.fr[code]=fr;errs.ar[code]=ar;}}
 function stateWords(rows){for(const [w,en,fr,ar] of rows){words.fr[w]=fr;words.ar[w]=ar;}}
 function fill(s,vars){return vars?s.replace(/\{(\w+)\}/g,(m,n)=>n in vars?String(vars[n]):m):s;}
 function one(s){
  const m=msg[locale];if(!m)return s;if(Object.hasOwn(m,s))return m[s];
  if(/[:)]$/.test(s)&&Object.hasOwn(m,s+' '))return m[s+' '].trimEnd();
  if(!prefixes)prefixes=Object.keys(msg.fr).filter(k=>/[ :(#]$/.test(k)).sort((a,b)=>b.length-a.length);
  const k=prefixes.find(x=>s.startsWith(x));if(!k)return s;const rest=s.slice(k.length);return m[k]+(Object.hasOwn(m,rest)?m[rest]:rest);
 }
 function tr(s,vars){return typeof s==='string'&&locale!=='en'?fill(one(s),vars):typeof s==='string'?fill(s,vars):s;}
 // Composite strings built by the UI ("Order ab12 \u00b7 submitted"): translate each fragment; state words by exact match.
 function trc(s){
  if(typeof s!=='string'||locale==='en'||!s.includes(' \u00b7 '))return tr(s);
  return s.split(' \u00b7 ').map(x=>words[locale]&&Object.hasOwn(words[locale],x)?words[locale][x]:one(x)).join(' \u00b7 ');
 }
 // Server error codes and client validation messages -> localized text; unknown codes get a generic message.
 function errorText(e){
  const c=typeof e==='string'?e:e&&e.message||'';
  if(Object.hasOwn(errEn,c))return locale==='en'?errEn[c]:errs[locale]?.[c]??errEn[c];
  const m=msg[locale];if(m&&c&&(Object.hasOwn(m,c)||one(c)!==c))return one(c);
  return /^[a-z][a-z0-9_]*$/.test(c)?tr('The request could not be completed.'):tr(c)||tr('Request failed');
 }
 function setLocale(l){if(!supported().includes(l)||l===locale)return;locale=l;save(l);apply();for(const f of listeners)f(l);}
 function mountSwitcher(slot){
  const label=document.createElement('label');label.className='lang-switch';
  const text=document.createElement('span');const sel=document.createElement('select');
  for(const l of supported()){const o=document.createElement('option');o.value=l;o.textContent=LABELS[l];sel.append(o);}
  const paint=()=>{text.textContent=t('ui.language');sel.value=locale;};
  sel.onchange=()=>setLocale(sel.value);listeners.push(paint);paint();label.append(text,sel);slot.replaceChildren(label);
 }
 const dateTime=(sec,tz)=>new Date(sec*1000).toLocaleString(locale,{timeZone:tz||'UTC',timeZoneName:'short'});
 const number=n=>new Intl.NumberFormat(locale).format(n);
 function applyDom(root){for(const el of (root||document).querySelectorAll('[data-i18n]'))el.textContent=t(el.getAttribute('data-i18n'));}
 listeners.push(()=>applyDom());
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>applyDom());
 // R02G: page translation for the customer pages. Translates fixed interface literals only (exact catalogue match, or a catalogue prefix that ends in
 // a space, colon or parenthesis). Anything inside [data-user] (merchant and customer text) is never translated. The English original of every node is kept,
 // so switching language back restores it exactly. Dynamic nodes added later by page scripts are translated by one MutationObserver.
 const ATTRS=['placeholder','aria-label','title'],SKIP='[data-user],script,style,textarea,pre,code,.lang-switch';
 const orig=new WeakMap();let observer=null;
 function tText(n){const p=n.parentElement;if(!p||p.closest(SKIP))return;const rec=orig.get(n),en=rec&&n.data===rec.shown?rec.en:n.data,core=en.trim();if(!core)return;
  const out=locale==='en'?core:one(core);if(out===core&&!rec)return;const lead=en.slice(0,en.length-en.trimStart().length),trail=en.slice(en.trimEnd().length),shown=lead+out+trail;if(n.data!==shown)n.data=shown;orig.set(n,{en,shown});}
 function tAttr(e,a){if(!e.hasAttribute||!e.hasAttribute(a)||e.closest(SKIP))return;const k='data-i18n-en-'+a,cur=e.getAttribute(a),rec=e.getAttribute(k),shownKey='data-i18n-shown-'+a;
  const en=rec!==null&&e.getAttribute(shownKey)===cur?rec:cur,out=locale==='en'?en:one(en.trim());if(out===en&&rec===null)return;e.setAttribute(k,en);e.setAttribute(shownKey,out);if(cur!==out)e.setAttribute(a,out);}
 function walk(root){if(!root)return;if(root.nodeType===3){tText(root);return;}if(root.nodeType!==1&&root.nodeType!==9)return;
  const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT);let n=w.currentNode;if(n.nodeType===1)for(const a of ATTRS)tAttr(n,a);
  while((n=w.nextNode())){if(n.nodeType===3)tText(n);else for(const a of ATTRS)tAttr(n,a);}}
 function translatePage(root){const r=root||document.body;if(!r)return;walk(r);
  if(!observer&&typeof MutationObserver==='function'){observer=new MutationObserver(ms=>{for(const m of ms){if(m.type==='childList')for(const x of m.addedNodes)walk(x);else if(m.type==='characterData')tText(m.target);else if(m.type==='attributes')tAttr(m.target,m.attributeName);}observer.takeRecords();});
   observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:ATTRS});}
  if(observer)observer.takeRecords();}
 listeners.push(()=>{if(observer)translatePage();});
 locale=detect();apply();
 register('ui',{en:{language:'Language'},fr:{language:'Langue'},ar:{language:'اللغة'}});
 window.TCDC_I18N={register,t,translatePage,messages,errorMessages,stateWords,tr,trc,errorText,applyDom,setLocale,mountSwitcher,dateTime,number,onChange:f=>listeners.push(f),get locale(){return locale;},get direction(){return RTL.has(locale)?'rtl':'ltr';},supported};
})();
