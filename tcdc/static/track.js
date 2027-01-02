'use strict';(()=>{const $=id=>document.getElementById(id),KEY='tcdc-order-track';let rev=null,cur=null;
const STEPS=[['submitted','Order received'],['accepted','Confirmed by business'],['in_progress','Preparing your order'],['ready','Ready for collection or delivery'],['fulfilled','Completed']];
const CHIP={submitted:'Received',accepted:'Confirmed',in_progress:'Preparing',ready:'Ready',fulfilled:'Completed',rejected:'Declined',cancelled:'Cancelled'};
const fmt=(n,c,d)=>c+' '+(d?(n/10**d).toFixed(d).replace(/\B(?=(\d{3})+(?!\d))/g,','):String(n).replace(/\B(?=(\d{3})+(?!\d))/g,','));
function el(t,x,c){const n=document.createElement(t);if(x!=null)n.textContent=x;if(c)n.className=c;return n}
function remember(id,secret){try{sessionStorage.setItem(KEY,JSON.stringify({id,secret}))}catch{}}
function recall(){try{const v=JSON.parse(sessionStorage.getItem(KEY)||'null');return v&&/^[a-f0-9]{32}$/.test(v.id)&&/^[a-f0-9]{64}$/.test(v.secret)?v:null}catch{return null}}
// A tracking link may carry reference.key in the URL fragment only (never sent to a server or in a Referer). It is moved into this tab's memory/session and removed from the address bar at once.
(()=>{const m=/^#([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(location.hash);if(m){remember(m[1],m[2]);history.replaceState(null,'',location.pathname+location.search)}})();
async function get(path,secret){const r=await fetch(path,{headers:{Authorization:'Bearer '+secret},cache:'no-store'});return r.ok?r.json():null}
function paint(d,checkout){
  cur=d;rev=d.revision;$('order-card').hidden=false;$('intro').hidden=true;$('recover').open=false;
  $('oc-business').textContent=d.business_name||'Your business';{const r=$('oc-ref');const idEl=el('code',d.id);idEl.setAttribute('dir','ltr');idEl.setAttribute('data-user','');const l1=el('div','Order #'+d.id.slice(0,8).toUpperCase()),l2=el('div','');l2.append(el('span','Full reference:'),document.createTextNode(' '),idEl);r.replaceChildren(l1,l2);}
  const chip=$('oc-chip');chip.textContent=CHIP[d.state]||d.state.replaceAll('_',' ');chip.className='chip chip-'+d.state;
  const lines=$('oc-lines');lines.replaceChildren();
  for(const l of d.estimate.lines||[]){const li=el('li',null,'oc-line'),pic=el('div',null,'oc-pic');if(l.image){const i=document.createElement('img');i.src=l.image;i.alt=l.name;i.width=64;i.height=64;i.loading='lazy';i.onerror=()=>{i.remove();pic.textContent=(l.name||'?').charAt(0).toUpperCase()};pic.append(i)}else pic.textContent=(l.name||'?').charAt(0).toUpperCase();
    const t=el('div');t.append(el('strong',l.name),el('p',(window.TCDC_I18N?TCDC_I18N.tr('Quantity: '):'Quantity: ')+l.quantity,'note'),el('p',fmt(l.subtotal_minor,l.currency,(d.estimate.totals?.[0]?.minor_unit_digits)??0)));li.append(pic,t);lines.append(li)}
  const t0=d.estimate.totals?.[0],digits=t0?.minor_unit_digits??0;
  const total=checkout?{n:checkout.amount_minor,c:checkout.currency}:t0?{n:t0.amount_minor,c:t0.currency}:null;$('oc-total').textContent=total?fmt(total.n,total.c,digits):'';
  $('oc-fulfil').textContent='Fulfilment: '+(checkout?(checkout.mode==='delivery'?'Delivery by the business':'Collection from the business'):'To be agreed with the business');
  const idx=STEPS.findIndex(s=>s[0]===d.state),ended=['rejected','cancelled'].includes(d.state),tl=$('oc-timeline');tl.replaceChildren();
  STEPS.forEach(([k,label],i)=>{const done=!ended&&i<=idx||ended&&i===0,li=el('li',label,done?'done':(i===idx+1&&!ended?'next':''));if(done){li.prepend(el('span','✓','tick'));li.setAttribute('aria-label',label+' — done')}else li.setAttribute('aria-label',label+' — not yet');if(!ended&&i===idx)li.setAttribute('aria-current','step');tl.append(li)});
  $('oc-ended').hidden=!ended;$('oc-ended').textContent=d.state==='rejected'?'The business declined this order.':d.state==='cancelled'?'This order was cancelled.':'';
  const cancel=$('cancel');cancel.hidden=d.state!=='submitted';cancel.disabled=d.state!=='submitted';
  $('status').textContent='Order '+d.id+' — '+d.state.replaceAll('_',' ')+'. No payment taken by Tentaship.';
}
async function load(id,secret,cancel=false){
  try{$('cancel').disabled=true;
    const r=await fetch('/api/v1/public/orders/'+id+(cancel?'/cancel':''),{method:cancel?'POST':'GET',headers:{Authorization:'Bearer '+secret,...(cancel?{'Content-Type':'application/json'}:{})},...(cancel?{body:JSON.stringify({expected_revision:rev})}:{}),cache:'no-store'});const d=await r.json().catch(()=>({}));
    if(!r.ok)throw Error('Order unavailable or cancellation not allowed. Refresh status.');
    remember(id,secret);const full=cancel?await get('/api/v1/public/orders/'+id,secret):d;
    const checkout=await get('/api/v1/public/orders/'+id+'/pcom-checkout',secret);
    paint(full||d,checkout);markSeen(id,(full||d).state);
    const al=await get('/api/v1/public/orders/'+id+'/alerts',secret),ul=$('alerts');ul.replaceChildren(...((al?.items)||[]).map(a=>el('li',(a.kind==='order'?'Order ':a.kind.replaceAll('_',' ')+': ')+(CHIP[a.state]||a.state.replaceAll('_',' ')).toLowerCase()+' · '+new Date(a.due_at*1000).toLocaleString())));
    paintNotify(id,secret);
    const c=await fetch('/api/v1/public/orders/'+id+'/contact-links',{method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:'{"topic":"order_reference"}'}).then(x=>x.ok?x.json():null).catch(()=>null);
    if(c?.url&&/^https:\/\/wa\.me\//.test(c.url)){const a=$('oc-contact');a.href=c.url;a.hidden=false}
  }catch(e){$('alerts').replaceChildren();$('status').textContent=e.message;$('order-card').hidden=!cur;if(!cur){$('intro').hidden=false;$('recover').open=true}}
}
$('refresh').onclick=()=>{const id=$('reference').value.trim().toLowerCase(),secret=$('secret').value.trim().toLowerCase();if(!/^[a-f0-9]{32}$/.test(id)||!/^[a-f0-9]{64}$/.test(secret)){$('status').textContent='Enter the complete reference and key.';return}cur=null;load(id,secret)};
$('cancel').onclick=()=>{const v=recall();if(v&&cur&&cur.state==='submitted'&&confirm('Cancel this order? This cannot be undone.'))load(v.id,v.secret,true)};
for(const id of ['reference','secret'])$(id).oninput=()=>{$('cancel').disabled=true;rev=null};

// Digital receipt: server-built from the immutable order snapshot. Payment is shown as the business's report, never as verified.
function receiptText(r){
  const d=r.minor_unit_digits,f=n=>fmt(n,r.currency,d),L=['Tentaship Commerce — order receipt','Reference: '+r.reference,'Business: '+r.business_name,...(r.table?['Table: '+r.table]:[]),'Date: '+new Date(r.ordered_at*1000).toISOString().slice(0,16).replace('T',' ')+' UTC','Status: '+r.status_label,''];
  for(const l of r.lines)L.push(l.quantity+' × '+l.name+'  '+f(l.line_total_minor));
  L.push('','Items: '+f(r.merchandise_subtotal_minor));if(r.delivery_fee_minor)L.push('Delivery: '+f(r.delivery_fee_minor));L.push('Total: '+f(r.total_minor),'Payment: '+r.payment.label+(r.payment.reported_received_minor?' ('+f(r.payment.reported_received_minor)+')':'')+' — not verified by Tentaship','',r.notice);
  return L.join('\n');
}
function paintReceipt(r){const d=r.minor_unit_digits,f=n=>fmt(n,r.currency,d),kv=$('rc-kv');kv.replaceChildren();$('rc-status').textContent=(['fulfilled'].includes(r.status)?'\u2713 Transaction completed':r.status_label);$('rc-biz').textContent=r.business_name;
  const row=(k,v)=>{kv.append(el('dt',k),el('dd',v))};row('Reference',r.reference);if(r.table)row('Table',r.table);row('Date',new Date(r.ordered_at*1000).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}));
  for(const l of r.lines)row(l.name+' \u00d7 '+l.quantity,f(l.line_total_minor));if(r.delivery_fee_minor)row('Delivery',f(r.delivery_fee_minor));row('Total',f(r.total_minor));row('Payment',(r.payment.label||'')+(r.payment.reported_received_minor?' ('+f(r.payment.reported_received_minor)+')':'')+' \u2014 not verified by Tentaship');}
$('receipt-btn').onclick=async()=>{const v=recall();if(!v)return;const r=await get('/api/v1/public/orders/'+v.id+'/receipt',v.secret);if(!r){$('status').textContent='Receipt unavailable.';return}
  const t=receiptText(r);$('rc-text').textContent=t;paintReceipt(r);$('receipt').hidden=false;$('rc-save').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([t],{type:'text/plain'}));a.download=r.reference+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)};
  if(navigator.share){$('rc-share').hidden=false;$('rc-share').onclick=()=>navigator.share({title:r.reference,text:t}).catch(()=>{})}$('receipt').scrollIntoView()};
// R02K: optional order messages. Shown only for channels the service has actually switched on; every one needs the customer's own consent and a verified code.
const NCH={email:['Email','Email address','you@example.com','email'],sms:['Text message','Phone number with country code','+256700000000','tel'],push:['Phone notification','Notification address (https)','https://','url']};
async function nfetch(id,secret,path,body){try{const r=await fetch('/api/v1/public/orders/'+id+'/notifications'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+secret,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store'});return {ok:r.ok,status:r.status,data:await r.json().catch(()=>null)}}catch{return {ok:false,status:0,data:null}}}
async function paintNotify(id,secret){
  const box=$('notify'),wrap=$('nt-channels');if(!box)return;const r=await nfetch(id,secret,'');if(!r.ok||!r.data){box.hidden=true;return}
  const list=r.data.channels||[],avail=list.filter(c=>c.available||c.status!=='off');box.hidden=false;wrap.replaceChildren();
  $('nt-note').textContent=avail.length?'Choose how you would like to hear about this order. Only order updates are sent. Your private key is never included.':'Order updates appear on this page. Email, text message and phone notifications are not switched on yet.';
  for(const c of avail){const meta=NCH[c.channel];if(!meta)continue;const fs=el('fieldset',null,'nt-ch'),lg=el('legend',meta[0]);fs.append(lg);const st=$('status');
    if(c.status==='on'){fs.append(el('p','Updates are sent to '+(c.destination||'your chosen address')+'.','note'));const b=el('button','Stop these messages');b.type='button';b.onclick=async()=>{await nfetch(id,secret,'/revoke',{channel:c.channel});paintNotify(id,secret)};fs.append(b)}
    else if(c.channel==='push'){
      // Web Push: the browser's own permission prompt and subscription are the proof; the push carries no data, so there is no code to type.
      const cl=el('label',null,'remember'),cb=document.createElement('input');cb.type='checkbox';cl.append(cb,document.createTextNode(' I agree to get a phone notification when this order changes.'));
      const on=el('button','Turn on phone notifications');on.type='button';const msg=el('p',null,'note');msg.setAttribute('role','status');
      on.onclick=async()=>{try{
        if(!cb.checked){msg.textContent='Please tick the box to agree.';return}
        if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window)){msg.textContent='This browser cannot receive phone notifications.';return}
        const cfg=await fetch('/api/v1/public/notifications/config',{cache:'no-store'}).then(x=>x.ok?x.json():null).catch(()=>null);const key=cfg&&cfg.push&&cfg.push.public_key;if(!key){msg.textContent='This kind of message is not available yet.';return}
        if(await Notification.requestPermission()!=='granted'){msg.textContent='Notifications are blocked in this browser. You can allow them in the browser settings.';return}
        const reg=await navigator.serviceWorker.ready,raw=atob(key.replace(/-/g,'+').replace(/_/g,'/')),app=Uint8Array.from(raw,ch=>ch.charCodeAt(0));
        const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:app});
        const x=await nfetch(id,secret,'',{channel:'push',destination:sub.endpoint,consent:true});
        if(x.ok)paintNotify(id,secret);else msg.textContent=x.data?.error==='invalid_destination'?'This browser\'s notification service is not supported.':'We could not turn this on. Please try again.';
      }catch{msg.textContent='We could not turn this on. Please try again.'}};
      fs.append(cl,on,msg)}
    else{
      const lab=el('label',meta[1]),inp=document.createElement('input');inp.type=meta[3];inp.placeholder=meta[2];inp.autocomplete='off';inp.maxLength=200;const iid='nt-d-'+c.channel;inp.id=iid;lab.htmlFor=iid;
      const cl=el('label',null,'remember'),cb=document.createElement('input');cb.type='checkbox';cl.append(cb,document.createTextNode(' I agree to receive updates about this order at this address.'));
      const send=el('button','Send me a code');send.type='button';const msg=el('p',null,'note');msg.setAttribute('role','status');
      const code=document.createElement('input');code.inputMode='numeric';code.maxLength=6;code.autocomplete='one-time-code';code.id='nt-c-'+c.channel;const cl2=el('label','6-digit code');cl2.htmlFor=code.id;const ver=el('button','Confirm code');ver.type='button';const cwrap=el('div');cwrap.hidden=c.status!=='needs_code';cwrap.append(cl2,code,ver);
      send.onclick=async()=>{const x=await nfetch(id,secret,'',{channel:c.channel,destination:inp.value.trim(),consent:cb.checked});msg.textContent=x.ok?'We sent a code. Enter it below.':x.data?.error==='consent_required'?'Please tick the box to agree.':x.data?.error==='channel_unavailable'?'This kind of message is not available yet.':x.status===429?'Too many tries. Please wait and try again.':'Check the address and try again.';if(x.ok)cwrap.hidden=false};
      ver.onclick=async()=>{const x=await nfetch(id,secret,'/verify',{channel:c.channel,code:code.value.trim()});if(x.ok)paintNotify(id,secret);else msg.textContent='That code did not work. Check it and try again.'};
      fs.append(lab,inp,cl,send,msg,cwrap)}
    wrap.append(fs)}
}
// R01G: same-device "My orders". Reads only what this browser saved with the customer's opt-in; no account, no server-side list.
const MINE='tcdc-my-orders',OPTOUT='tcdc-my-orders-optout',KEEP_DAYS=30,GROUPS=[['Active',['submitted','accepted','in_progress','ready']],['Completed',['fulfilled']],['Cancelled or declined',['rejected','cancelled']]];
function mineList(){try{const l=JSON.parse(localStorage.getItem(MINE)||'[]');return Array.isArray(l)?l.filter(x=>x&&/^[a-f0-9]{32}$/.test(x.id)&&/^[a-f0-9]{64}$/.test(x.secret)&&(!x.ts||Date.now()-x.ts<KEEP_DAYS*864e5)).slice(0,20):[]}catch{return[]}}
function mineSave(l){try{localStorage.setItem(MINE,JSON.stringify(l))}catch{}}
// R01J: remember the last status the customer actually looked at, so the list can flag an order whose status changed since then (in-app only).
function markSeen(id,state){const l=mineList();const x=l.find(y=>y.id===id);if(x&&x.seen!==state){x.seen=state;mineSave(l)}}
async function mineStatus(x){try{const r=await fetch('/api/v1/public/orders/'+x.id,{headers:{Authorization:'Bearer '+x.secret},cache:'no-store'});return r.ok?await r.json():null}catch{return undefined}}
async function paintMine(){
  const list=mineList(),box=$('mine');box.hidden=!list.length;const em=$('mine-empty');if(em)em.hidden=!!list.length||!!cur;if(!list.length){if(!cur)$('recover').open=true;return;}const g=$('mine-groups');g.replaceChildren(el('p','Loading your orders…','note'));
  const rows=[];for(let i=0;i<list.length;i+=4)rows.push(...await Promise.all(list.slice(i,i+4).map(async x=>({x,d:await mineStatus(x)}))));
  g.replaceChildren();
  for(const [title,states] of GROUPS){const part=rows.filter(r=>r.d&&states.includes(r.d.state));if(!part.length)continue;g.append(el('h3',title+' ('+part.length+')'));const ul=el('ul',null,'my-orders');
    for(const {x,d} of part){const li=el('li'),b=el('button',''),rm=el('button','Remove');const bn=d.business_name||'Your business',upd=x.seen&&x.seen!==d.state&&!(recall()&&recall().id===x.id);const av=el('span',[...bn][0]||'•','oc-av');av.setAttribute('aria-hidden','true');const tx=el('span','','oc-tx'),nm=el('b',bn);nm.setAttribute('data-user','');tx.append(nm,el('small','#'+d.id.slice(0,8).toUpperCase()));const ch=el('span',(CHIP[d.state]||d.state),'chip');b.append(av,tx,ch);if(upd)b.append(el('span','Status updated','oc-upd'));b.classList.add('oc-card');b.type=rm.type='button';rm.classList.add('oc-rm');rm.setAttribute('aria-label','Remove order '+d.id.slice(0,8).toUpperCase()+' from this device');
      b.onclick=()=>{remember(x.id,x.secret);cur=null;load(x.id,x.secret);window.scrollTo({top:0,behavior:'smooth'})};rm.onclick=()=>{mineSave(mineList().filter(y=>y.id!==x.id));paintMine()};li.append(b,rm);ul.append(li)}g.append(ul)}
  const gone=rows.filter(r=>r.d===null);if(gone.length){g.append(el('h3','No longer available ('+gone.length+')'));const ul=el('ul',null,'my-orders');for(const {x} of gone){const li=el('li'),rm=el('button','Remove #'+x.id.slice(0,8).toUpperCase()+' from this device');rm.type='button';rm.onclick=()=>{mineSave(mineList().filter(y=>y.id!==x.id));paintMine()};li.append(rm);ul.append(li)}g.append(ul)}
  if(rows.some(r=>r.d===undefined))g.append(el('p','Some orders could not be checked because there is no connection.','note'));
}
{const c=$('mine-optin');if(c){try{c.checked=localStorage.getItem(OPTOUT)!=='1';}catch{}c.onchange=()=>{try{if(c.checked)localStorage.removeItem(OPTOUT);else localStorage.setItem(OPTOUT,'1');}catch{}};}}
$('mine-forget').onclick=()=>{if(confirm('Remove all saved orders from this device? Your orders are not cancelled.')){mineSave([]);paintMine()}};
paintMine();
const v=recall();if(v){$('status').textContent='Loading your order…';load(v.id,v.secret)}
})();
