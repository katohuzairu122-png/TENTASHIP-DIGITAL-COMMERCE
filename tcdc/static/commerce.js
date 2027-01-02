'use strict';
(() => {
 const root=document.querySelector('#main[data-endpoint]'); if(!root)return;
 const $=id=>document.getElementById(id), items=Array.from(document.querySelectorAll('.commerce-item')).map(el=>({el,...JSON.parse(el.dataset.info)}));
 const version=Number(root.dataset.version), key='tcdc-basket:'+root.dataset.endpoint+':'+version;
 const basket=new Map(), compared=new Set(); let generation=0; let approved=null, order=null, pending=null, submitting=false; const orderKey=key+':order';
 try{const saved=JSON.parse(sessionStorage.getItem(orderKey)||'null');if(saved&&saved.secret&&saved.id)order=saved; else if(saved&&saved.secret&&(saved.payload||saved.recover))pending=saved;}catch{}
 const itemFor=id=>items.find(i=>i.entry_id===id), lineKey=(id,sku)=>JSON.stringify([id,sku]);
 function valid(l){const i=itemFor(l.entry_id);return i&&i.el.querySelector('.add')&&Number.isInteger(l.quantity)&&l.quantity>=1&&l.quantity<=100&&(i.variants.length?i.variants.some(v=>v.sku===l.variant_sku):l.variant_sku===null);}
 try{const saved=JSON.parse(sessionStorage.getItem(key)||'[]');if(Array.isArray(saved))for(const l of saved.slice(0,50))if(l&&valid(l))basket.set(lineKey(l.entry_id,l.variant_sku),{entry_id:l.entry_id,variant_sku:l.variant_sku,quantity:l.quantity});}catch{}
 function node(tag,text){const e=document.createElement(tag);e.textContent=text;return e;}
 function save(){try{sessionStorage.setItem(key,JSON.stringify([...basket.values()]));}catch{}}
 function status(t){$('status').textContent=t;}
 const mode=$('checkout-mode');
 // R02E: the same-device list is on by default; the customer's choice is remembered and can be changed here or in My orders.
 {const rb=$('remember-order');if(rb){try{if(localStorage.getItem('tcdc-my-orders-optout')==='1')rb.checked=false;}catch{}rb.addEventListener('change',()=>{try{if(rb.checked)localStorage.removeItem('tcdc-my-orders-optout');else localStorage.setItem('tcdc-my-orders-optout','1');}catch{}});}}
 function invalidate(){generation++;approved=null;if($('checkout-consent'))$('checkout-consent').checked=false;$('estimate-result').replaceChildren();if($('submit-order'))$('submit-order').disabled=true;}
 function tl(s,v){return window.TCDC_I18N?TCDC_I18N.tr(s,v):s.replace(/\{(\w+)\}/g,(m,k)=>v[k]);}
 function fmt(n,c,d){return c+' '+(n/10**d).toLocaleString('en',{minimumFractionDigits:d,maximumFractionDigits:d});}
 function update(){invalidate();save();const b=$('basket');b.replaceChildren();b.classList.add('bk');
 if(!basket.size){b.append(node('p','Your basket is empty.'));}
 let sum=0,cur='',digits=0,mixed=false,known=true;
 for(const [k,l] of basket){const i=itemFor(l.entry_id),v=i.variants.find(x=>x.sku===l.variant_sku);
  const row=document.createElement('div');row.className='bk-row';
  const pic=document.createElement('div');pic.className='bk-pic';if(i.img){const im=document.createElement('img');im.src=i.img;im.alt='';im.width=72;im.height=72;im.loading='lazy';pic.append(im);}else{const ph=node('span',[...String(i.name)][0]||'•');ph.className='ph';ph.setAttribute('aria-hidden','true');pic.append(ph);}
  const info=document.createElement('div');info.className='bk-info';const nm=node('p',i.name+(v?' — '+Object.entries(v.options).map(([a,c])=>a+': '+c).join(', '):''));nm.className='bk-name';nm.setAttribute('data-user','');
  const pr=node('p',i.price);pr.className='bk-price';pr.setAttribute('data-user','');
  const q=document.createElement('div');q.className='bk-qty';
  const dec=node('button','−'),inc=node('button','+'),val=node('output',String(l.quantity));dec.type=inc.type='button';dec.setAttribute('aria-label','Decrease quantity of '+i.name);inc.setAttribute('aria-label','Increase quantity of '+i.name);val.setAttribute('aria-live','polite');
  dec.disabled=l.quantity<=1;inc.disabled=l.quantity>=100;
  const set=n=>{l.quantity=n;update();status('Basket updated.');};
  dec.addEventListener('click',()=>{if(l.quantity>1)set(l.quantity-1);});inc.addEventListener('click',()=>{if(l.quantity<100)set(l.quantity+1);});
  q.append(dec,val,inc);info.append(nm,pr,q);
  const rm=node('button','');rm.type='button';rm.className='bk-rm';rm.setAttribute('aria-label','Remove '+i.name);rm.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>';
  rm.addEventListener('click',()=>{basket.delete(k);update();status('Item removed.');});
  row.append(pic,info,rm);b.append(row);
  if(i.minor===null||!i.currency)known=false;else{if(cur&&cur!==i.currency)mixed=true;cur=i.currency;digits=i.digits;sum+=i.minor*l.quantity;}}
 const st=$('subtotal');if(st){st.replaceChildren();if(basket.size&&known&&!mixed){st.append(node('span','Subtotal'),node('b',fmt(sum,cur,digits)));}}
 $('estimate').disabled=!basket.size;{const c=$('to-checkout');if(c){c.setAttribute('aria-disabled',String(!basket.size));c.tabIndex=basket.size?0:-1;}}}
 function filter(){const q=$('search').value.trim().toLocaleLowerCase();let count=0;for(const i of items){const text=[i.name,i.description,...Object.values(i.attributes),...Object.values(i.specifications)].join(' ').toLocaleLowerCase();i.el.hidden=!(text.includes(q)&&(!$('category').value||i.category_id===$('category').value)&&(!$('kind').value||i.kind===$('kind').value));if(!i.el.hidden)count++;}$('results').textContent=tl('{n} matching items',{n:count});}
 function comparison(){const out=$('comparison');out.replaceChildren();if(!compared.size){out.append(node('p','Select items to compare.'));return;}const grid=node('div','');grid.className='items';for(const id of compared){const i=itemFor(id), card=node('article','');card.className='item';card.append(node('h3',i.name),node('p',i.price));for(const [k,v] of Object.entries({...i.attributes,...i.specifications}))card.append(node('p',k+': '+v));grid.append(card);}out.append(grid);}
 for(const i of items){const cb=i.el.querySelector('.compare');cb.addEventListener('change',()=>{if(cb.checked){if(compared.size>=3){cb.checked=false;status('Compare at most three items.');return;}compared.add(i.entry_id);}else compared.delete(i.entry_id);comparison();});i.el.querySelector('.add')?.addEventListener('click',()=>{const sku=i.variants.length?i.el.querySelector('.variant').value:null;if(i.variants.length&&!sku){status('Choose an option for '+i.name);i.el.querySelector('.variant').focus();return;}const k=lineKey(i.entry_id,sku),old=basket.get(k);if(old&&old.quantity>=100||!old&&basket.size>=50){status('Basket limit reached.');return;}basket.set(k,{entry_id:i.entry_id,variant_sku:sku,quantity:old?old.quantity+1:1});update();status(i.name+' added to basket.');});}
 for(const id of ['search','category','kind'])$(id).addEventListener(id==='search'?'input':'change',filter);
 $('clear').addEventListener('click',()=>{basket.clear();update();status('Basket cleared.');});
 function money(n,c,d){const scale=10**d;return c+' '+Math.floor(n/scale)+(d?'.'+String(n%scale).padStart(d,'0'):'');}
 $('estimate').addEventListener('click',async()=>{invalidate();const request=generation;status('Working out your total…');try{const r=await fetch(root.dataset.endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version,lines:[...basket.values()],...(mode?{mode:mode.value,...(mode.value==='delivery'&&$('delivery-zone')?.value?{zone_code:$('delivery-zone').value}:{})}:{})})});const data=await r.json();if(request!==generation)return;if(!r.ok){status(r.status===409?'Catalogue or pricing changed. Reload and review your selection.':'We could not work out your total. Please check your basket.');return;}const out=$('estimate-result');out.append(node('h3','Your total (no order placed yet)'));if(data.table)out.append(node('p',tl('Table: {t}',{t:data.table.context})));for(const l of data.lines){const digits=data.totals.find(t=>t.currency===l.currency).minor_unit_digits;out.append(node('p',l.name+' × '+l.quantity+' — '+money(l.subtotal_minor,l.currency,digits)));if(l.production)out.append(node('p','Made to order: estimated '+l.production.lead_time_days+' calendar days from acceptance.'));}for(const t of data.totals)out.append(node('p','Subtotal: '+money(t.amount_minor,t.currency,t.minor_unit_digits)));approved={version,lines:[...basket.values()].map(x=>({...x}))};if(mode){const c=data.checkout;approved.mode=c.mode;if(c.delivery_zone)approved.zone_code=c.delivery_zone.code;approved.consent={settings_revision:c.settings_revision,payment_method:c.payment_method,currency:c.currency,amount_minor:c.amount_minor,accepted:true,...(c.delivery_zone?{zone_code:c.delivery_zone.code}:{})};out.append(node('p','Local amount due: '+money(c.amount_minor,c.currency,data.totals[0].minor_unit_digits)+' · '+c.payment_method.replaceAll('_',' ')+' · Delivery fee: '+money(c.delivery_fee_minor,c.currency,data.totals[0].minor_unit_digits)+'. Tax not calculated.'));}if($('submit-order')&&!order&&(!pending||pending.recover))$('submit-order').disabled=false;status('This is your total. Nothing is reserved or paid yet.');}catch{if(request===generation)status('We could not work out your total. Please try again.');}});
 if(mode)mode.addEventListener('change',invalidate);$('delivery-zone')?.addEventListener('change',invalidate);
// R01D: plain customer wording for order states (the state names themselves are unchanged).
 const PLAIN={submitted:'Waiting for the business to confirm',accepted:'Confirmed by the business',rejected:'The business could not accept this order',in_progress:'Being prepared',ready:'Ready',fulfilled:'Completed',cancelled:'Cancelled'};
 // R01G: same-device order list. Opt-in checkbox; stores reference and private key in this browser only, at most 20 orders.
 function keepMine(o){try{const cb=$('remember-order');if(!cb||!cb.checked||localStorage.getItem('tcdc-my-orders-optout')==='1'||!/^[a-f0-9]{32}$/.test(o.id)||!/^[a-f0-9]{64}$/.test(o.secret))return;const l=JSON.parse(localStorage.getItem('tcdc-my-orders')||'[]').filter(x=>x&&x.id!==o.id);l.unshift({id:o.id,secret:o.secret,ts:Date.now(),seen:o.state});localStorage.setItem('tcdc-my-orders',JSON.stringify(l.slice(0,20)));}catch{}}
 function storeOrder(v){try{sessionStorage.setItem(orderKey,JSON.stringify(v));}catch{}}
 function showOrder(d){order={id:d.id,secret:(order||pending).secret,revision:d.revision,state:d.state};pending=null;storeOrder(order);keepMine(order);$('order-status').textContent='Your order was sent. Reference '+d.id+'. '+(typeof d.context_label==='string'&&d.context_label.startsWith('Table: ')?tl('Table: {t}',{t:d.context_label.slice(7)})+'. ':'')+(PLAIN[d.state]||'Status: '+d.state.replaceAll('_',' '))+'.';$('tracking-key').textContent='Private tracking key. Save it to check your order later: '+order.secret;$('cancel-order').disabled=d.state!=='submitted';try{sessionStorage.setItem('tcdc-order-track',JSON.stringify({id:d.id,secret:order.secret}));}catch{}if(!$('order-confirmation-link')){const a=document.createElement('a');a.id='order-confirmation-link';a.href='/track-order';a.className='button-link primary';a.textContent='See my order';$('tracking-key').after(a);const back=document.createElement('a');back.id='order-back-link';back.href=root.dataset.menuHref||(root.dataset.endpoint.startsWith('/api/v1/public/pcom/storefront/')?'/shop/'+root.dataset.endpoint.split('/')[6]:'/commerce/store/'+root.dataset.endpoint.split('/')[6]);back.className='button-link';back.textContent='Back to menu';a.after(back);}if(mode)fetch('/api/v1/public/orders/'+d.id+'/pcom-checkout',{headers:{Authorization:'Bearer '+order.secret}}).then(r=>r.ok?r.json():null).then(x=>{if(x)$('order-status').textContent+=' Payment: pay the business directly when you get your order.';}).catch(()=>{});$('submit-order').disabled=true;}
 async function track(cancel=false){if(!order){$('order-status').textContent='No order in this tab.';return;}try{const r=await fetch('/api/v1/public/orders/'+order.id+(cancel?'/cancel':''),{method:cancel?'POST':'GET',headers:{'Authorization':'Bearer '+order.secret,...(cancel?{'Content-Type':'application/json'}:{})},...(cancel?{body:JSON.stringify({expected_revision:order.revision})}:{})});const d=await r.json();if(!r.ok){$('order-status').textContent='We could not check your order just now. Please try again.';return;}showOrder(d);}catch{$('order-status').textContent='No connection. Please try again.';}}
 if($('submit-order')){
 $('submit-order').addEventListener('click',async()=>{if(submitting||order||(!approved&&(!pending||pending.recover)))return;submitting=true;$('submit-order').disabled=true;try{if(!pending||pending.recover){if(mode){if(!$('checkout-consent').checked){$('order-status').textContent='Please tick the box to agree to the total shown.';$('submit-order').disabled=false;return;}approved.customer_name=$('customer-name').value;approved.customer_phone=$('customer-phone').value;approved.delivery_destination=$('delivery-destination').value;}const bytes=crypto.getRandomValues(new Uint8Array(32));const secret=pending?.secret||Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');pending={secret,payload:{...approved,request_token:secret}};storeOrder(mode?{secret,recover:true}:pending);}const r=await fetch(root.dataset.endpoint.replace(/\/quote$/,'/orders'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pending.payload)});const d=await r.json();if(!r.ok){if([400,404,409,415].includes(r.status)){if(mode&&d.error==='idempotency_conflict'){pending={secret:pending.secret,recover:true};storeOrder(pending);await recover();return;}pending=null;storeOrder(null);invalidate();$('order-status').textContent='The business could not take this order. Reload the page and review your total again.';}else{$('order-status').textContent='Retry the same request.';$('submit-order').disabled=false;}return;}showOrder(d);basket.clear();update();}catch{$('order-status').textContent='Submission uncertain. Retry the same request.';$('submit-order').disabled=false;}finally{submitting=false;}});
 $('track-order').addEventListener('click',()=>track());$('cancel-order').addEventListener('click',()=>track(true));
 }
 async function recover(){if(!mode||!pending?.recover)return;try{const r=await fetch(root.dataset.endpoint.replace(/\/quote$/,'/recover'),{method:'POST',headers:{Authorization:'Bearer '+pending.secret}});if(r.ok){showOrder(await r.json());return;}if(r.status===404){$('order-status').textContent='No committed order found. Review the same basket and re-enter the same contact details to retry safely.';return;}throw Error();}catch{$('order-status').textContent='Recovery unavailable. Reload to check again; do not start a duplicate order.';}}
 filter();comparison();update();if(mode&&pending?.recover)recover();else if($('submit-order')&&pending){$('submit-order').disabled=false;$('order-status').textContent='Previous request unresolved. Retry the same request.';}if($('track-order')&&order)track();
 // R02C: the checkout page works out the server-authoritative total as soon as it opens (one request; the basket survives navigation in this tab).
 {const tc=$('to-checkout');if(tc)tc.addEventListener('click',e=>{if(!basket.size)e.preventDefault();});}
 if(root.dataset.view==='checkout'&&basket.size&&!order&&!pending)$('estimate').click();
})();
// NEW-TDC-07-R02: customer menu interactions. Uses only existing public request endpoints; DOM text via textContent only.
(()=>{
 const root=document.querySelector('#main[data-menu]');if(!root)return;
 const $=id=>document.getElementById(id),cat=root.dataset.catalogue,version=Number(root.dataset.version);
 const base='/api/v1/public/commerce/store/'+cat+'/requests',skey='tcdc-menu-req:'+cat;
 const tl=(s,v)=>window.TCDC_I18N?TCDC_I18N.tr(s,v):s.replace(/\{(\w+)\}/g,(m,k)=>v[k]);
 const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
 // R01K: the per-card JSON is parsed only when a card is opened (up to 200 cards per menu), not at page load.
 const cards=[...document.querySelectorAll('.menu-card')].map(c=>({c,hay:c.dataset.search,cat:c.dataset.cat}));
 let activeCat='',config=null,configError=false;
 const hex=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
 // Grouped thousands with fixed minor-unit digits (UGX 150,000), identical to the server-rendered prices.
 const fmt=(minor,cur,d)=>{const a=Math.abs(minor),u=10**d,w=String(Math.floor(a/u)).replace(/\B(?=(\d{3})+(?!\d))/g,',');return (minor<0?'-':'')+cur+' '+w+(d>0?'.'+String(a%u).padStart(d,'0'):'');};
 const money=(minor,cur,d)=>fmt(minor,cur,d);
 const store={get(){try{const v=JSON.parse(sessionStorage.getItem(skey)||'[]');return Array.isArray(v)?v.filter(x=>x&&/^[a-f0-9]{32}$/.test(x.id)&&/^[a-f0-9]{64}$/.test(x.secret)).slice(0,20):[];}catch{return[];}},add(x){try{sessionStorage.setItem(skey,JSON.stringify([x,...this.get()].slice(0,20)));}catch{}}};
 async function call(url,method='GET',data,secret){const r=await fetch(url,{method,headers:{...(data?{'Content-Type':'application/json'}:{}),...(secret?{Authorization:'Bearer '+secret}:{})},body:data?JSON.stringify(data):undefined,cache:'no-store'});const j=await r.json().catch(()=>null);if(!r.ok)throw Error(j?.error||('http_'+r.status));return j;}
 const human=e=>({rate_limited:'Too many requests. Please wait a minute and try again.',publication_changed:'The menu was just updated. Reload the page and try again.',quote_unavailable:'This business is not accepting requests right now.',request_unavailable_or_stale:'This request changed. Refresh and try again.',not_found:'We could not find that. Reload the page and try again.'})[e.message]||('Something went wrong. Please try again. (code: '+String(e.message).slice(0,40)+')');
 function requestEntry(c){const a=$('store-request-action');if(!a)return;a.hidden=true;a.removeAttribute('href');if(!c||root.dataset.kind==='q')return;
  const modes=c.modes||[],branches=c.branches||[],resources=c.resources||[],entries=c.entries||[];
  const booking=modes.filter(m=>['appointment','table','room'].includes(m)&&resources.some(r=>r.kind===m&&branches.some(b=>b.id===r.branch_id)));
  const quote=modes.includes('quote')&&branches.length>0&&entries.length>0;
  if(!booking.length&&!quote)return;const selected=booking.length===1&&!quote?booking[0]:quote&&!booking.length?'quote':null;
  a.href='/requests/store/'+cat+(selected?'#mode='+selected:'');a.textContent=quote&&booking.length?'Booking and quotations':quote?'Request quotation':'Book now';a.classList.toggle('primary',!$('order-now'));a.hidden=false;
 }
 let configPending=null;
 async function loadConfig(){if(config||configError)return config;if(configPending)return configPending;configPending=(async()=>{try{config=await call(base);requestEntry(config);}catch{configError=true;}return config;})();return configPending;}
 // Search and categories.
 function filter(){const q=$('menu-search').value.trim().toLowerCase();let n=0;for(const x of cards){const ok=(!activeCat||x.cat===activeCat)&&(!q||x.hay.includes(q));x.c.hidden=!ok;if(ok)n++;}$('menu-empty').hidden=n>0||!cards.length;$('menu-count').textContent=cards.length?tl(n===1?'{n} item':'{n} items',{n}):'';}
 $('menu-search').addEventListener('input',filter);
 for(const b of document.querySelectorAll('.chip'))b.addEventListener('click',()=>{activeCat=b.dataset.cat;for(const o of document.querySelectorAll('.chip'))o.setAttribute('aria-pressed',String(o===b));filter();});
 filter();
 function open(d,opener){d.returnTo=opener||document.activeElement;if(!d.open)d.showModal();}
 for(const d of document.querySelectorAll('dialog'))d.addEventListener('close',()=>{try{d.returnTo?.focus();}catch{}});
 function close(d){d.close();}
 function head(d,idv,title){d.replaceChildren();const h=el('h2',title);h.id=idv;h.tabIndex=-1;d.append(h);return h;}
 function closeBtn(parent,d){const b=el('button','Close');b.type='button';b.addEventListener('click',()=>close(d));parent.append(b);}
 // Item dialog: detail, quantity, and the request actions.

 // UAT-04R: swipeable gallery (native scroll-snap), thumbnails, tap-to-zoom, lazy loading and per-photo alt text. Same-origin images only.
 function gallery(info){
  const imgs=info.imgs,box=el('div','','gallery');box.setAttribute('role','group');box.setAttribute('aria-roledescription','carousel');box.setAttribute('aria-label',info.name+' photos');
  const track=el('div','','g-track');track.tabIndex=0;
  imgs.forEach((m,i)=>{const s=el('div','','g-slide');s.setAttribute('role','group');s.setAttribute('aria-label','Photo '+(i+1)+' of '+imgs.length);const im=el('img');im.src=m.url;im.alt=m.alt;im.decoding='async';im.loading=i?'lazy':'eager';im.draggable=false;const zb=el('button','');zb.type='button';zb.className='g-zoom';zb.setAttribute('aria-label','Zoom photo '+(i+1));zb.append(im);zb.addEventListener('click',()=>zoom(i));s.append(zb);track.append(s);});
  box.append(track);if(imgs.length<2)return box;
  const go=i=>{const k=Math.max(0,Math.min(imgs.length-1,i));track.children[k].scrollIntoView({behavior:'smooth',block:'nearest',inline:'center'});};
  let cur=0;const thumbs=el('div','','g-thumbs'),count=el('p','','g-count');count.setAttribute('aria-live','polite');
  const mark=i=>{cur=i;count.textContent=(i+1)+' / '+imgs.length;[...thumbs.children].forEach((b,k)=>b.setAttribute('aria-current',String(k===i)));};
  imgs.forEach((m,i)=>{const b=el('button','');b.type='button';b.setAttribute('aria-label','Show photo '+(i+1));const im=el('img');im.src=m.url;im.alt='';im.loading='lazy';im.decoding='async';b.append(im);b.addEventListener('click',()=>go(i));thumbs.append(b);});
  const prev=el('button','‹','g-nav g-prev'),next=el('button','›','g-nav g-next');prev.type=next.type='button';prev.setAttribute('aria-label','Previous photo');next.setAttribute('aria-label','Next photo');prev.addEventListener('click',()=>go(cur-1));next.addEventListener('click',()=>go(cur+1));
  track.addEventListener('scroll',()=>{const w=track.clientWidth||1;const i=Math.round(track.scrollLeft/w);if(i!==cur)mark(i);},{passive:true});
  track.addEventListener('keydown',ev=>{if(ev.key==='ArrowRight'){ev.preventDefault();go(cur+1);}else if(ev.key==='ArrowLeft'){ev.preventDefault();go(cur-1);}});
  box.append(prev,next,count,thumbs);mark(0);return box;
 }
 function zoom(i){
  const z=$('zoom-dialog')||(()=>{const x=document.createElement('dialog');x.id='zoom-dialog';x.setAttribute('aria-label','Photo');document.body.append(x);return x;})();
  const imgs=JSON.parse(document.getElementById('item-dialog').dataset.imgs||'[]');
  z.replaceChildren();const im=el('img');im.className='zoom-img';im.src=imgs[i].url;im.alt=imgs[i].alt;const c=el('button','Close');c.type='button';c.className='btn-view';c.addEventListener('click',()=>z.close());
  im.addEventListener('click',()=>im.classList.toggle('x2'));z.append(c,im);z.addEventListener('click',ev=>{if(ev.target===z)z.close();});if(!z.open)z.showModal();c.focus();
 }
 function itemDialog(info,opener,preset){
  const d=$('item-dialog');d.dataset.imgs=JSON.stringify(info.imgs||[]);const h=head(d,'item-title',info.name);let qty=1;
  if(info.imgs&&info.imgs.length)d.append(gallery(info));
  else if(info.img){const i=el('img');i.className='big';i.src=info.img;i.alt=info.alt;d.append(i);}
  d.append(el('p',info.price||'Request price','price'));const b=el('span',info.avl,'badge '+info.av);d.append(el('p'));d.lastChild.append(b);
  if(info.desc)d.append(el('p',info.desc));
  const out=el('p','');out.setAttribute('role','status');out.setAttribute('aria-live','polite');
  const acts=el('div','','dlg-actions'),form=el('form');form.hidden=true;form.noValidate=true;
  if(info.variants){d.append(el('p','This item has options. Use the basket page to choose them, or contact the business.'));}
  const qrow=el('div','','qty'),dec=el('button','−'),inc=el('button','+'),val=el('output','1');dec.type=inc.type='button';dec.setAttribute('aria-label','Decrease quantity');inc.setAttribute('aria-label','Increase quantity');
  const total=el('p','');
  const upd=()=>{val.textContent=String(qty);total.textContent=info.minor===null?'Total: price on request':'Total: '+money(info.minor*qty,info.currency,info.digits);};
  dec.onclick=()=>{qty=Math.max(1,qty-1);upd();};inc.onclick=()=>{qty=Math.min(100,qty+1);upd();};
  const ql=el('span','Quantity');qrow.append(ql,dec,val,inc);if(!info.variants)d.append(qrow,total);upd();
  const intents={order:['Request order','Order request','Add a note for the business (optional)'],ask:['Ask availability','Availability question','Your question (optional)'],info:['Request more information','Information request','What would you like to know?'],offer:[info.minor===null?'Request offer':'Make a price offer',info.minor===null?'Offer request':'Price offer','Describe what you need']};
  let intent=null;const msgL=el('label','Message'),msg=el('textarea');msg.maxLength=500;msg.rows=3;msgL.append(msg);
  const amtL=el('label','Your offered price ('+(info.currency||'')+')'),amt=el('input');amt.inputMode='decimal';amtL.append(amt);amtL.hidden=true;
  const send=el('button','Send to business');send.type='submit';send.className='btn-view';
  form.append(msgL,amtL,send);
  function choose(k){intent=k;form.hidden=false;msgL.firstChild.textContent=intents[k][2];amtL.hidden=!(k==='offer'&&info.currency);msg.focus();}
  if(!info.variants)for(const k of ['order','ask','info','offer']){const a=el('button',intents[k][0]);a.type='button';a.addEventListener('click',()=>choose(k));acts.append(a);}
  form.addEventListener('submit',async ev=>{ev.preventDefault();out.className='';out.textContent='Sending…';send.disabled=true;
   try{
    const c=await loadConfig();if(!c||!c.modes.includes('quote')||!c.branches.length)throw Error('quote_unavailable');
    let text='['+intents[intent][1]+'] '+(msg.value||'').replace(/[\u0000-\u001f\u007f]+/g,' ').trim();
    if(intent==='offer'&&amt.value.trim()){const m=amt.value.trim().match(/^(\d{1,9})(?:\.(\d{1,3}))?$/);if(!m||(m[2]||'').length>(info.digits??0))throw Error('invalid_amount');text+=' · Offered '+info.currency+' '+amt.value.trim();}
    if(!text.replace(/^\[[^\]]*\]\s*/,'')&&intent!=='order')text+=' (no details)';
    const secret=hex(),r=await call(base,'POST',{kind:'quote',version,branch_id:c.branches[0].id,request_token:secret,details:{entry_id:info.id,quantity:qty,requirements:text.slice(0,900),variant_sku:null}});
    store.add({id:r.id,secret,item:info.name,intent:intents[intent][1],at:Date.now()});
    out.className='msg-ok';out.textContent='Sent. The business will reply under My requests.';form.hidden=true;acts.hidden=true;
   }catch(e){out.className='msg-err';out.textContent=e.message==='invalid_amount'?'Enter a valid amount.':human(e);send.disabled=false;}
  });
  if(root.dataset.wa==='1'){const ws=el('select');ws.setAttribute('aria-label','What would you like to ask on WhatsApp?');for(const [v,t] of [['availability','Check availability'],['information','More information'],['offer','Request an offer']]){const o=el('option',t);o.value=v;ws.append(o);}const wb=el('button','Ask about this item on WhatsApp');wb.type='button';wb.addEventListener('click',()=>waLink(wb,'/api/v1/public/stores/'+cat+'/contact-links',{topic:ws.value,item_id:info.id},null,out));d.append(ws,wb);}
  const foot=el('div','','dlg-actions');closeBtn(foot,d);
  const my=el('button','My requests');my.type='button';my.addEventListener('click',()=>{close(d);requestsDialog(my);});foot.append(my);
  d.append(acts,form,out,foot);open(d,opener);
  loadConfig().then(c=>{if(!c||!c.modes.includes('quote')||!c.branches.length){acts.hidden=true;form.hidden=true;out.textContent='This business is not taking requests online yet. You can still browse the menu.';}else if(preset)choose(preset);});
  if(!preset)h.focus();
 }
 // My requests: item-linked conversation, offer, counter-offer, accept/decline, order confirmation.

 // Accepted offer on a personal storefront: explicit checkout (cash only, no payment) with separate consent to the current total.
 // R04: leaving-Tentaship disclosure before any external link (WhatsApp, Google Maps). Nothing is opened silently.
 function leave(opener,destination,url){
  const d=$('leave-dialog');head(d,'leave-title','Leaving Tentaship');
  d.append(el('p','You are about to open '+destination+' in a new tab. '+(destination==='WhatsApp'?'The business’s number and your message text are shared with WhatsApp, whose terms apply. Tentaship does not see or record that chat.':'The place or address is shared with Google Maps, whose terms apply. Tentaship does not track your location.')));
  const foot=el('div','','dlg-actions'),go=el('a','Continue to '+destination);go.href=url;go.target='_blank';go.rel='noopener noreferrer';go.className='btn-view';go.addEventListener('click',()=>setTimeout(()=>close(d),0));
  foot.append(go);closeBtn(foot,d);d.append(foot);open(d,opener);
 }
 async function waLink(opener,url,body,secret,out){
  try{const r=await call(url,'POST',body,secret);leave(opener,'WhatsApp',r.url);}catch(e){if(out)out.textContent=e.message==='contact_unavailable'?'The business has not enabled WhatsApp contact.':human(e);}
 }
 async function checkoutForm(m,r,digits,reopen){
  const base='/api/v1/public/requests/'+m.id+'/conversion/checkout';
  let opts;try{opts=await call(base+'-options','GET',null,m.secret);}catch{return null;}
  const modes=[opts.collection&&'collection',opts.delivery&&'delivery'].filter(Boolean);if(!modes.length)return null;
  const f=el('form','','checkout-form'),st=el('p','');st.setAttribute('role','status');
  const ml=el('label','How would you like to receive it?'),ms=el('select');for(const k of modes){const o=el('option',k==='collection'?'Collection from the business':'Delivery (the business confirms)');o.value=k;ms.append(o);}ml.append(ms);
  const zl=el('label','Delivery area'),zs=el('select');zl.append(zs);
  if(opts.pricing.type==='zones')for(const z of opts.pricing.zones){const o=el('option',z.label+' · '+fmt(z.amount_minor,z.currency,digits(z.currency)));o.value=z.code;zs.append(o);}
  const nl=el('label','Your name'),ni=el('input');ni.maxLength=100;ni.required=true;nl.append(ni);
  const pl=el('label','Phone (with country code, e.g. +256700000000)'),pi=el('input');pi.type='tel';pi.maxLength=20;pi.required=true;pl.append(pi);
  const al=el('label','Delivery address (area, street, building)'),ai=el('input');ai.maxLength=240;al.append(ai);
  const money=t=>fmt(t.amount_minor,t.currency,digits(t.currency));
  const cl=el('label','',''),ck=el('input');ck.type='checkbox';ck.required=true;const ct=el('span','');cl.append(ck,ct);
  const b=el('button','Place order request','btn-view');b.type='submit';let v=null;
  const cond=el('p','');
  async function sync(){
   const mode=ms.value,zone=mode==='delivery'&&opts.pricing.type==='zones'?zs.value:undefined;
   al.hidden=mode==='collection';ai.required=mode==='delivery';zl.hidden=!(mode==='delivery'&&opts.pricing.type==='zones');
   b.disabled=true;v=null;ct.textContent=' Checking the current terms…';
   try{v=await call(base,'POST',{mode,...(zone?{zone_code:zone}:{})},m.secret);const t=v.checkout;
    ct.textContent=' I agree to pay '+money(t)+' in cash on '+(mode==='collection'?'collection':'delivery')+(t.delivery_fee_minor?' (includes delivery fee '+money({currency:t.currency,amount_minor:t.delivery_fee_minor})+')':'')+'. No payment is taken online.';
    cond.textContent=mode==='delivery'?'Delivery is a request: the business confirms or declines it. Charges shown include the delivery fee.':'Collection is arranged with the business after it accepts your order.';b.disabled=false;
   }catch(e){ct.textContent=' ';cond.textContent=human(e);}
  }
  ms.addEventListener('change',sync);zs.addEventListener('change',sync);
  f.append(el('p','Offer accepted. Complete your order request:'),ml,zl,nl,pl,al,cl,cond,b,st);
  f.addEventListener('submit',async ev=>{ev.preventDefault();if(!v)return;b.disabled=true;st.textContent='Working…';const t=v.checkout;
   try{await call(base,'POST',{mode:ms.value,...(t.zone_code?{zone_code:t.zone_code}:{}),expected_revision:v.request_revision,customer_name:ni.value.trim(),customer_phone:pi.value.trim(),delivery_destination:ms.value==='delivery'?ai.value.trim():'',consent:{accepted:true,settings_revision:t.settings_revision,payment_method:t.payment_method,currency:t.currency,amount_minor:t.amount_minor,...(t.zone_code?{zone_code:t.zone_code}:{})}},m.secret);await reopen();}
   catch(e){st.textContent=human(e);b.disabled=false;}});
  await sync();return f;
 }
 // R04: after an order exists, the customer may message the business on WhatsApp or (delivery only) share a delivery location once, with consent.
 async function orderTools(m,orderId){
  const box=el('div','','order-tools'),out=el('p','');out.setAttribute('role','status');
  const url='/api/v1/public/orders/'+orderId;let loc=null;
  try{loc=await call(url+'/delivery-location','GET',null,m.secret);}catch{return null;}
  const wa=el('button','Message the business on WhatsApp');wa.type='button';wa.addEventListener('click',()=>waLink(wa,url+'/contact-links',{topic:loc.mode==='delivery'?'delivery':'collection'},m.secret,out));box.append(wa);
  if(loc.mode==='delivery'){
   if(loc.shared)box.append(el('p','Your delivery location was shared with the business.'));
   else{
    const ask=el('button','Share my delivery location (optional)');ask.type='button';
    ask.addEventListener('click',()=>{ask.hidden=true;
     box.append(el('p','Your device will ask for permission. Your location is sent once, only to this business for this delivery. It is not tracked and is never shown publicly. You can skip this and use your typed address.'));
     const go=el('button','Allow and share once','btn-view');go.type='button';
     go.addEventListener('click',()=>{if(!navigator.geolocation){out.textContent='Location is not available on this device. Your typed address will be used.';return;}go.disabled=true;out.textContent='Waiting for your device…';
      navigator.geolocation.getCurrentPosition(async p=>{try{await call(url+'/delivery-location','POST',{consent:true,latitude_e6:Math.round(p.coords.latitude*1e6),longitude_e6:Math.round(p.coords.longitude*1e6),accuracy_m:Math.min(100000,Math.max(0,Math.round(p.coords.accuracy||0)))},m.secret);out.textContent='Location shared with the business.';go.hidden=true;}catch(e){out.textContent=human(e);go.disabled=false;}},()=>{out.textContent='Location permission was not given. Your typed address will be used.';go.disabled=false;},{enableHighAccuracy:false,timeout:15000,maximumAge:0});});
     box.append(go);});
    box.append(ask);
   }
  }
  box.append(out);return box;
 }

 // Private conversation with the business about this request (bounded, immutable; never changes the request itself).
 async function conversation(m,r){
  const box=el('div','','conv'),base='/api/v1/public/requests/'+m.id+'/messages',open=['submitted','offered','accepted'].includes(r.state);
  let t;try{t=await call(base,'GET',null,m.secret);}catch(e){return null;}
  if(!t.items.length&&!open)return null;
  box.append(el('strong','Messages'));
  for(const x of t.items)box.append(el('p',(x.author==='customer'?'You: ':'Business: ')+x.body));
  if(!open)return box;
  const f=el('form'),i=el('input'),b=el('button','Send message','btn-view'),st=el('p','');i.maxLength=500;i.required=true;i.setAttribute('aria-label','Write a message to the business');b.type='submit';st.setAttribute('role','status');f.append(i,b,st);
  f.addEventListener('submit',async ev=>{ev.preventDefault();b.disabled=true;st.textContent='Sending…';try{await call(base,'POST',{body:i.value,message_key:Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')},m.secret);const nb=await conversation(m,r);box.replaceWith(nb);}catch(e){st.textContent=human(e);b.disabled=false;}});
  box.append(f);return box;
 }
 async function requestsDialog(opener){
  const d=$('my-dialog');head(d,'my-title','My requests');const list=el('div');d.append(list);const foot=el('div','','dlg-actions');closeBtn(foot,d);d.append(foot);open(d,opener);
  const mine=store.get();if(!mine.length){list.append(el('p','You have no requests in this browser session. Requests you send appear here; keep this tab open to follow replies.'));return;}
  list.append(el('p','Loading…'));
  const rows=[];
  for(const m of mine){try{rows.push({m,r:await call('/api/v1/public/requests/'+m.id,'GET',null,m.secret)});}catch(e){rows.push({m,e});}}
  list.replaceChildren();
  for(const {m,r,e} of rows){
   const row=el('div','','req-row');row.append(el('strong',m.item+' · '+m.intent));
   if(e){row.append(el('p','Could not load this request. '+human(e)));list.append(row);continue;}
   const T={submitted:'Sent — waiting for the business.',offered:'The business sent an offer.',accepted:'You accepted the offer.',rejected:'The business declined this request.',cancelled:'This request was cancelled.',expired:'This request expired.'};
   row.append(el('p',T[r.state]||('Status: '+r.state)));
   {const cv=await conversation(m,r);if(cv)row.append(cv);}
   const line=(r.payload.lines||[r.payload])[0];if(line?.quantity)row.append(el('p','Quantity: '+line.quantity));
   if(r.payload.requirements)row.append(el('p','Your message: '+r.payload.requirements));
   const digits=c=>c==='KWD'?3:['UGX','JPY'].includes(c)?0:2;
   const counter=[...r.history].reverse().find(h=>h.details?.counteroffer);if(r.state==='submitted'&&counter){const c=counter.details.counteroffer;row.append(el('p','Your counter-offer: '+c.currency+' '+(c.amount_minor/10**digits(c.currency)).toFixed(digits(c.currency))+' — waiting for the business.'));}
   const st=el('p','');st.setAttribute('role','status');
   const act=(label,fn,cls)=>{const b=el('button',label,cls);b.type='button';b.addEventListener('click',async()=>{b.disabled=true;st.textContent='Working…';try{await fn();await requestsDialog(opener);}catch(x){st.className='msg-err';st.textContent=human(x);b.disabled=false;}});return b;};
   if(r.state==='offered'&&r.offer){
    const o=r.offer;row.append(el('p','Offer: '+fmt(o.amount_minor,o.currency,digits(o.currency))+' · '+o.terms));
    const exp=new Date(o.expires_at*1000);row.append(el('p','Valid until '+exp.toLocaleString()));
    const a=el('div','','dlg-actions');
    a.append(act('Accept offer',()=>call('/api/v1/public/requests/'+m.id,'POST',{action:'accept',expected_revision:r.revision},m.secret),'btn-view'),act('Decline',()=>call('/api/v1/public/requests/'+m.id,'POST',{action:'cancel',expected_revision:r.revision},m.secret)));
    const cf=el('form');const cl=el('label','Counter-offer ('+o.currency+')'),ci=el('input');ci.inputMode='decimal';cl.append(ci);const tl=el('label','Note (optional)'),ti=el('input');ti.maxLength=200;tl.append(ti);const cb=el('button','Send counter-offer');cb.type='submit';cf.append(cl,tl,cb);
    cf.addEventListener('submit',async ev=>{ev.preventDefault();cb.disabled=true;try{const mm=ci.value.trim().match(/^(\d{1,9})(?:\.(\d{1,3}))?$/);const n=digits(o.currency);if(!mm||(mm[2]||'').length>n)throw Error('invalid_amount');const minor=Number(mm[1])*10**n+Number((mm[2]||'').padEnd(n,'0'));await call('/api/v1/public/requests/'+m.id,'POST',{action:'counter',expected_revision:r.revision,amount_minor:minor,currency:o.currency,terms:ti.value.replace(/[\u0000-\u001f\u007f]+/g,' ').trim()},m.secret);await requestsDialog(opener);}catch(x){st.className='msg-err';st.textContent=x.message==='invalid_amount'?'Enter a valid amount.':human(x);cb.disabled=false;}});
    row.append(a,cf);
   }
   let canConvert=false;if(r.state==='accepted'&&!r.conversion){try{const v=await call('/api/v1/public/requests/'+m.id+'/conversion','GET',null,m.secret);canConvert=v.status==='preview';}catch{canConvert=false;}if(!canConvert){const co=await checkoutForm(m,r,digits,()=>requestsDialog(opener));if(co)row.append(co);else row.append(el('p','Offer accepted. The business will confirm the next step with you.'));}}
   if(r.state==='accepted'&&!r.conversion&&canConvert)row.append(act('Confirm order request',async()=>{const p='/api/v1/public/requests/'+m.id+'/conversion',v=await call(p,'GET',null,m.secret);if(v.status!=='preview')throw Error('request_unavailable_or_stale');const t=v.estimate.totals[0];await call(p,'POST',{expected_revision:v.request_revision,amount_minor:t.amount_minor,currency:t.currency},m.secret);},'btn-view'));
   if(r.conversion?.status==='authorized')row.append(el('p','Order confirmed by you. The business will create your order.'));
   if(r.conversion?.status==='converted'){row.append(el('p','Your order was created. Reference: '+r.conversion.order_id));try{sessionStorage.setItem('tcdc-order-track',JSON.stringify({id:r.conversion.order_id,secret:m.secret}));}catch{}const a=el('a','Track this order');a.href='/track-order';row.append(a);{const ot=await orderTools(m,r.conversion.order_id);if(ot)row.append(ot);}}
   if(['submitted'].includes(r.state)&&!counter)row.append(act('Cancel request',()=>call('/api/v1/public/requests/'+m.id,'POST',{action:'cancel',expected_revision:r.revision},m.secret)));
   row.append(st);list.append(row);
  }
 }
 function infoDialog(opener,contact){
  const d=$('info-dialog');head(d,'info-title','Details');contact=true;
  const out=el('p','');out.setAttribute('role','status');
  if(contact){
   d.append(el('p','Pick an item and choose Ask availability or Request more information; the business replies under My requests.'));
   if(root.dataset.wa==='1'){const w=el('button','Message on WhatsApp');w.type='button';w.addEventListener('click',()=>waLink(w,'/api/v1/public/stores/'+cat+'/contact-links',{topic:'general'},null,out));d.append(w);}
   if(root.dataset.dir){d.append(el('p',root.dataset.addr||''));const g=el('button','Directions');g.type='button';g.addEventListener('click',()=>leave(g,'Google Maps',root.dataset.dir));d.append(g);}
  }
  if(root.dataset.follow){ // UWS-05: Details -> choose -> consent notice -> explicit request -> result, close to menu.
   const fb=root.dataset.follow,fk='tcdc.follow.'+fb,HEX=/^[a-f0-9]{64}$/;
   const read=()=>{try{const v=localStorage.getItem(fk);if(!v)return null;if(HEX.test(v))return {k:v,s:'on'};const o=JSON.parse(v);return o&&HEX.test(o.k)&&(o.s==='on'||o.s==='pending')?{k:o.k,s:o.s}:null;}catch{return null;}};
   const write=o=>{try{const t=JSON.stringify({...o,label:(document.querySelector('.store-id h1')?.textContent||'').trim().slice(0,120)});localStorage.setItem(fk,t);return localStorage.getItem(fk)===t;}catch{return false;}};
   const fbtn=el('button','Follow this business'),remove=el('button','Remove saved follow');fbtn.type=remove.type='button';
   let phase='missing',created=null,busy=false;
   const post=async(path,k,extra={})=>{const r=await fetch('/api/v1/public/followers'+path,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({business_id:fb,key:k,...extra})});return {status:r.status,data:await r.json()};};
   const render=()=>{fbtn.textContent=phase==='active'?'Following. Tap to stop':phase==='expired'?'Follow again':phase==='unknown'?'Retry follow status':'Follow this business';fbtn.disabled=remove.disabled=busy;remove.hidden=!read()||phase==='active';};
   const feedback=r=>{if(r.status===429)out.textContent='Too many attempts. Please try again in a few minutes.';else if(r.status===409)out.textContent='This business is not accepting followers right now.';else out.textContent='This could not be saved. Try again.';};
   const refresh=async()=>{const st=read();if(!st){phase='missing';return;}phase='unknown';const r=await post('/status',st.k);if(r.status!==200){feedback(r);return;}phase=r.data.state;created=r.data.created_at??null;
    if(phase==='active')write({k:st.k,s:'on'});
    if(phase==='expired')out.textContent='Your follow has expired. Follow again to start a new 24-month period.';
   };
   const run=async(fn)=>{if(busy)return;busy=true;render();out.textContent='';try{await fn();}catch{out.textContent='This could not be saved. Try again.';}finally{busy=false;render();}};
   const stop=async()=>{const st=read();if(!st)return;const r=await post('/remove',st.k);if(r.status!==200){feedback(r);return;}try{if(read()?.k===st.k)localStorage.removeItem(fk);}catch{}phase='missing';created=null;out.textContent='You no longer follow this business.';};
   remove.addEventListener('click',()=>run(stop));
   fbtn.addEventListener('click',()=>run(async()=>{
    if(phase==='unknown'){await refresh();return;}
    if(phase==='active'){await stop();return;}
    const st=read();let k=st?.k;if(!k){const a=new Uint8Array(32);crypto.getRandomValues(a);k=Array.from(a,x=>x.toString(16).padStart(2,'0')).join('');}
    if(!write({k,s:'pending'})){out.textContent='This browser cannot save your choice, so following is not available here.';return;}
    const renewing=phase==='expired',r=await post(renewing?'/renew':'',k,renewing?{expected_created_at:created}:{});
    if(r.status===409&&(renewing||r.data.error==='follow_expired')){await refresh();if(phase==='missing')out.textContent='Your saved follow is no longer active. Choose Follow this business to start again.';else if(phase==='expired'&&r.data.error!=='follow_expired')feedback(r);return;}
    if(r.status!==(renewing?200:201)){feedback(r);return;}
    write({k,s:'on'});phase='active';created=r.data.created_at;out.textContent='You now follow this business on this browser.';
   }));
   d.append(el('p','Following is anonymous and lasts 24 months. Renew only if you choose. Nothing is sent to you.','note'),fbtn,remove);
   render();if(read())run(refresh); // status only: visiting or opening Details never creates or renews a follow.
  }
  d.append(el('p','Browse without an account. Prices and availability are set by the business. Nothing is paid online and nothing is final until the business confirms it.','note'));
  d.append(out);const foot=el('div','','dlg-actions');closeBtn(foot,d);d.append(foot);open(d,opener);
 }
 // R01B: direct add-to-basket on the menu. Same sessionStorage key and line shape the basket page reads; the server still re-prices every line at estimate time.
 const bEnd=root.dataset.basketEndpoint,bKey=bEnd?'tcdc-basket:'+bEnd+':'+version:null;
 const bGet=()=>{try{const v=JSON.parse(sessionStorage.getItem(bKey)||'[]');return Array.isArray(v)?v.filter(l=>l&&/^[a-f0-9]{32}$/.test(l.entry_id)&&l.variant_sku===null&&Number.isInteger(l.quantity)&&l.quantity>=1&&l.quantity<=100).slice(0,50):[];}catch{return[];}};
 function bCount(){const n=bKey?bGet().reduce((a,l)=>a+l.quantity,0):0,c=$('basket-count');if(c){c.hidden=!n;c.textContent=n?String(n):'';}const nav=document.querySelector('.bottom-nav [data-nav="basket"]');if(nav)nav.setAttribute('aria-label',n?'Basket, '+n+(n===1?' item':' items'):'Basket');}
 function bAdd(info,btn){if(!bKey||!info.addable)return;const l=bGet(),row=l.find(x=>x.entry_id===info.id);if(row){if(row.quantity>=100){$('menu-count').textContent='You can add at most 100 of one item.';return;}row.quantity+=1;}else if(l.length>=50){$('menu-count').textContent='Your basket is full.';return;}else l.push({entry_id:info.id,variant_sku:null,quantity:1});try{sessionStorage.setItem(bKey,JSON.stringify(l));}catch{$('menu-count').textContent='Your browser could not keep the basket. Open the basket page instead.';return;}bCount();$('menu-count').textContent=info.name+' added to your basket.';btn.classList.add('added');setTimeout(()=>btn.classList.remove('added'),1200);}
 root.addEventListener('click',ev=>{const b=ev.target.closest('button[data-act]');if(!b)return;const card=b.closest('.menu-card'),info=JSON.parse(card.dataset.info);if(b.dataset.act==='add'){bAdd(info,b);return;}itemDialog(info,b,b.dataset.act==='view'?null:b.dataset.act);});
 bCount();
 $('open-details').addEventListener('click',e=>infoDialog(e.currentTarget,false));
 $('share-store').addEventListener('click',async e=>{const url=location.origin+location.pathname;try{if(navigator.share){await navigator.share({title:document.title,url});return;}await navigator.clipboard.writeText(url);e.currentTarget.textContent='Link copied';setTimeout(()=>{e.currentTarget.textContent='Share';},2000);}catch{e.currentTarget.textContent='Copy the address bar';}});
 for(const b of document.querySelectorAll('.bottom-nav button'))b.addEventListener('click',()=>{const k=b.dataset.nav;if(k==='requests')requestsDialog(b);else if(k==='details')infoDialog(b,false);else if(k==='basket')location.assign(root.dataset.basketHref||'/commerce/store/'+cat);else window.scrollTo({top:0,behavior:'smooth'});});
 if(/\/item\/[a-f0-9]{32}$/.test(location.pathname)&&cards.length===1)itemDialog(JSON.parse(cards[0].c.dataset.info),null,null);
 loadConfig();
})();
// R02G: language switcher and page translation (fixed interface text only; merchant and customer text is marked data-user and never translated).
(()=>{const I=window.TCDC_I18N;if(!I)return;const slot=document.getElementById('lang-slot');if(slot)I.mountSwitcher(slot);I.translatePage();})();
