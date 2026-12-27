'use strict';
// Shared customer application shell: one navigation (Home, Explore, Orders, Requests, Account) rendered the same way on every
// general customer page. Active destination comes from the current route. It is separate from business-storefront navigation and
// from merchant and platform navigation. Static markup only; no merchant content, no credentials, no network access.
(()=>{
 const NS='http://www.w3.org/2000/svg';
 const ITEMS=[
  ['home','Home','/discover','M4 11 12 4l8 7v9h-5v-6H9v6H4z'],
  ['explore','Explore','/discover#discover','M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5'],
  ['orders','Orders','/track-order','M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6'],
  ['requests','Requests','/track-request','M4 5h16v11H9l-5 4zM8 9h8M8 12h5'],
  ['account','Account','/merchant/personal','M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 21a7 7 0 0 1 14 0']
 ];
 const tr=s=>{try{return (window.TCDC_I18N&&window.TCDC_I18N.tr)?window.TCDC_I18N.tr(s):s;}catch{return s;}};
 // Route -> active destination. Receipts and payment summaries belong to Orders; search results belong to Explore.
 function activeKey(loc){
  const p=loc.pathname.replace(/\/+$/,'')||'/';
  if(p==='/track-order'||p==='/track-finance')return 'orders';
  if(p==='/track-request')return 'requests';
  if(p==='/merchant/personal')return 'account';
  if(p==='/discover')return (loc.hash==='#discover'||loc.search.includes('q='))?'explore':'home';
  return '';
 }
 function icon(d){const s=document.createElementNS(NS,'svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('class','cust-ico');s.setAttribute('aria-hidden','true');s.setAttribute('focusable','false');const p=document.createElementNS(NS,'path');p.setAttribute('d',d);s.append(p);return s;}
 function build(){
  for(const old of document.querySelectorAll('nav.dsc-nav'))old.remove();
  if(document.getElementById('customer-nav'))return document.getElementById('customer-nav');
  const nav=document.createElement('nav');nav.id='customer-nav';nav.className='cust-shell-nav';nav.setAttribute('aria-label',tr('Customer navigation'));
  for(const [key,label,href,d] of ITEMS){const a=document.createElement('a');a.href=href;a.dataset.n=key;a.append(icon(d));const t=document.createElement('span');t.textContent=tr(label);a.append(t);nav.append(a);}
  const bar=document.querySelector('.tcdc-brandbar'),skip=document.querySelector('a.skip');
  if(bar)bar.after(nav);else if(skip)skip.after(nav);else document.body.prepend(nav);
  document.body.classList.add('has-cust-nav');return nav;
 }
 function paint(){const nav=document.getElementById('customer-nav');if(!nav)return;const k=activeKey(location);for(const a of nav.querySelectorAll('a')){if(a.dataset.n===k)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');}}
 const run=()=>{build();paint();};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',run);else run();
 window.addEventListener('hashchange',paint);window.addEventListener('popstate',paint);window.addEventListener('pageshow',paint);
 if(window.TCDC_I18N&&window.TCDC_I18N.onChange)window.TCDC_I18N.onChange(()=>{const nav=document.getElementById('customer-nav');if(!nav)return;nav.setAttribute('aria-label',tr('Customer navigation'));nav.querySelectorAll('a').forEach((a,i)=>{a.lastChild.textContent=tr(ITEMS[i][1]);});});
})();

// UAT-FINAL-R01 item 05: private fields (order reference, private tracking key) are inert until the person focuses them, so browsers and
// password managers have nothing to autofill on load and never treat the pair as a saved login. Nothing is stored or logged here.
(()=>{
 const unlock=e=>{const i=e.target;if(i&&i.matches&&i.matches('input[data-private-field][readonly]'))i.removeAttribute('readonly');};
 for(const t of ['focusin','pointerdown','touchstart','keydown'])document.addEventListener(t,unlock,true);
})();
