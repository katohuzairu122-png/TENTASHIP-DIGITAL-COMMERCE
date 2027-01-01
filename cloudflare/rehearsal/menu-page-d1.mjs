// NEW-TDC-07-R02: mobile-first customer menu. Server-rendered from the immutable published snapshot only.
// No merchant HTML/CSS/JS, no stock quantities, no private contact data; the interactive layer lives in commerce.js (no inline script).
const esc=x=>String(x??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const IMG=/^\/media\/[a-f0-9]{32}$/;
export function availability(d){
 const v=String(d?.specifications?.Availability??'');
 if(v==='In stock')return {key:'in',label:'In stock'};
 if(v==='Temporarily unavailable')return {key:'out',label:'Out of stock'};
 if(v==='Made to order'||d?.production)return {key:'order',label:'Available to order'};
 return {key:'ask',label:'Ask availability'};
}
// Grouped thousands, fixed minor-unit digits: UGX 150,000 / USD 12.50. Integer minor units are the only source of truth.
export function formatMoney(minor,currency,digits){const neg=minor<0,abs=Math.abs(minor),unit=10**digits,whole=Math.floor(abs/unit),frac=abs%unit;const g=String(whole).replace(/\B(?=(\d{3})+(?!\d))/g,',');return (neg?'-':'')+currency+' '+g+(digits>0?'.'+String(frac).padStart(digits,'0'):'');}
export function priceOf(p){
 if(!p||!Number.isSafeInteger(p.amount_minor)||!Number.isInteger(p.minor_unit_digits)||p.minor_unit_digits<0||p.minor_unit_digits>3)return null;
 const m=p.discount_minor??p.amount_minor;return {currency:p.currency,digits:p.minor_unit_digits,amount_minor:m,text:formatMoney(m,p.currency,p.minor_unit_digits)};
}

const DAY=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
// Trust facts are server-derived: the badge is an administrator decision (never merchant-supplied), hours are plain text.
function trustRow(trust,item){
 if(!trust)return '';
 const hrs=Array.isArray(trust.hours)?'<details class="store-hours"><summary>Opening hours</summary><ul>'+trust.hours.map(h=>'<li>'+DAY[h.day]+': '+(h.closed?'Closed':esc(h.open)+' – '+esc(h.close))+'</li>').join('')+'</ul><p class="note">Local time of the business. For information only.</p></details>':'';
 const rep=/^[a-f0-9]{32}$/.test(trust.business_id||'')?'<a class="store-report" href="/help?business='+trust.business_id+(item&&/^[a-f0-9]{32}$/.test(item)?'&item='+item:'')+'#report-business">Report this '+(item?'item':'business')+'</a>':'';
 return '<div class="wrap trust-row">'+(trust.verified?'<span class="verified-badge" title="An administrator checked this business\'s information. This is not a guarantee of quality.">✓ Verified by Tentaship</span>':'')+hrs+rep+'</div>';
}
export function renderMenuPage({snap,kind,id,item,businessName,contact={whatsapp:false,location:null},trust=null,profile={description:null,accent:'ink'},basket=null}){
 const design=snap.storefront??{},title=businessName||snap.name,sub=design.tagline||(businessName&&businessName!==snap.name?snap.name:''),entries=item?snap.entries.filter(e=>e.id===item):snap.entries;
 const cats=(snap.groups??[]).filter(g=>g.kind==='category'||!(snap.groups??[]).some(x=>x.kind==='category'));
 const used=new Set(entries.map(e=>e.category_id).filter(Boolean)),chips=cats.filter(g=>used.has(g.id));
 const cards=entries.map(e=>{
  const d=e.details??{},pr=design.show_prices===false?null:priceOf(d.price),av=availability(d),img=(d.media??[]).find(m=>m.kind==='image'&&IMG.test(m.url));
  const info={id:e.id,name:e.name,desc:design.show_descriptions===false?'':String(d.description??''),img:img?.url??'',alt:img?.alt??e.name,imgs:(d.media??[]).filter(m=>m.kind==='image'&&IMG.test(m.url)).slice(0,5).map(m=>({url:m.url,alt:String(m.alt||e.name)})),price:pr?.text??'',minor:pr?.amount_minor??null,currency:pr?.currency??'',digits:pr?.digits??null,av:av.key,avl:av.label,variants:(d.variants??[]).length>0,made:!!d.production,kind:e.kind};
  // R01B: a direct basket action only for plain priced products; options, made-to-order and quotes keep the existing dialog/basket page.
  const addable=!!basket&&e.kind==='product'&&!!pr&&!(d.variants??[]).length&&!d.production&&av.key!=='out';info.addable=addable;
  const search=[e.name,info.desc,...Object.values(d.attributes??{})].join(' ').toLowerCase();
  const more=Math.max(0,info.imgs.length-1),pic=img?'<img src="'+esc(IMG.test(img.thumb??'')?img.thumb:img.url)+'" alt="'+esc(img.alt)+'" loading="lazy" decoding="async" width="320" height="240">'+(more?'<span class="more-photos" aria-label="'+(more+1)+' photos">+'+more+'</span>':''):'<span class="ph" aria-hidden="true">'+esc([...String(e.name)][0]??'•')+'</span>';
  return '<article class="menu-card" data-id="'+esc(e.id)+'" data-cat="'+esc(e.category_id??'')+'" data-search="'+esc(search)+'" data-info="'+esc(JSON.stringify(info))+'"><div class="menu-pic">'+pic+'</div><div class="menu-body"><h3 data-user>'+esc(e.name)+'</h3>'+(info.desc?'<p class="desc" data-user>'+esc(info.desc)+'</p>':'')+'<p class="price"'+(pr?' data-user':'')+'>'+(pr?esc(pr.text):'Request price')+'</p><p><span class="badge '+av.key+'">'+esc(av.label)+'</span></p><div class="menu-btns'+(addable?' has-add':'')+'">'+(addable?'<button type="button" class="btn-add" data-act="add">Add to basket</button>':'')+'<button type="button" class="btn-view" data-act="view">View item</button><button type="button" class="btn-alt" data-act="'+(pr?'ask':'offer')+'">'+(pr?'Ask availability':'Request offer')+'</button></div></div></article>';
 }).join('');
 const chipHtml='<button type="button" class="chip" data-cat="" aria-pressed="true">All items</button>'+chips.map(g=>'<button type="button" class="chip" data-user data-cat="'+esc(g.id)+'" aria-pressed="false">'+esc(g.name)+'</button>').join('');
 const initial=esc([...String(title)][0]??'•');
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><link rel="stylesheet" href="/assets/storefront.css"><script defer src="/assets/i18n.js"></script><script defer src="/assets/i18n-messages.js"></script><script defer src="/assets/commerce.js"></script></head>'
 +'<body class="tcdc-public-store menu-store" data-accent="'+esc(['ink','forest','ocean','plum','sunset'].includes(profile?.accent)?profile.accent:'ink')+'"><a class="skip" href="#main">Skip to menu</a>'
 +'<header class="store-head"><div class="wrap"><div class="store-id"><div class="store-logo" aria-hidden="true">'+initial+'</div><div data-user><h1>'+esc(title)+'</h1>'+(sub?'<p class="store-sub">'+esc(sub)+'</p>':'')+(profile?.description?'<p class="store-about">'+esc(profile.description)+'</p>':'')+'</div></div>'
 +'<div class="store-actions"><button type="button" id="share-store">Share</button><button type="button" id="open-contact">Contact business</button><button type="button" id="open-details">Business details</button></div></div></header>'
 +(contact.whatsapp||contact.location?'<div class="wrap contact-row">'+(contact.location?'<p class="store-place" data-user>'+esc(contact.location.address||'Location available')+'</p>':'')+'<div class="contact-actions">'+(contact.whatsapp?'<button type="button" id="open-wa">WhatsApp</button>':'')+(contact.location?'<button type="button" id="open-dir">Directions</button>':'')+'</div></div>':'')
 +trustRow(trust,item)
 +'<main id="main" class="wrap" data-menu="1" data-catalogue="'+esc(snap.id)+'" data-version="'+esc(snap.version)+'" data-kind="'+esc(kind)+'"'+(contact.whatsapp?' data-wa="1"':'')+(basket?' data-basket-endpoint="'+esc(basket.endpoint)+'" data-basket-href="'+esc(basket.href)+'"':'')+(contact.location?' data-dir="'+esc(contact.location.directions_url)+'" data-addr="'+esc(contact.location.address)+'"':'')+'>'
 +'<section aria-labelledby="menu-title"><h2 id="menu-title">'+(item?'Item':'Our menu')+'</h2>'+(item?'<p><a href="/shop/'+esc(id)+'">Back to full menu</a></p>':'')
 +'<label class="menu-search"><span class="sr">Search menu</span><input id="menu-search" type="search" placeholder="Search menu" autocomplete="off" maxlength="80"></label>'
 +(chips.length?'<div class="chips" role="group" aria-label="Categories">'+chipHtml+'</div>':'')
 +'<p id="menu-count" role="status" aria-live="polite"></p><div class="menu-grid" id="menu-grid">'+(cards||'<p>No items are published yet.</p>')+'</div><p id="menu-empty" hidden>No items match your search.</p></section>'
 +'<section class="info-card"><p>No account needed. The business confirms every request before anything is final.</p>'+(kind!=='q'?'<p><a href="/commerce/store/'+esc(snap.id)+'">Compare items and prepare a basket</a></p>':'')+(kind==='shop'?'<p><a href="/shop/'+esc(id)+'/checkout">Guest checkout (if enabled)</a></p>':'')+'</section></main>'
 +'<dialog id="item-dialog" aria-labelledby="item-title"></dialog><dialog id="my-dialog" aria-labelledby="my-title"></dialog><dialog id="info-dialog" aria-labelledby="info-title"></dialog><dialog id="leave-dialog" aria-labelledby="leave-title"></dialog>'
 +'<nav class="bottom-nav" aria-label="Customer navigation"><button type="button" data-nav="menu" aria-current="page">Menu</button>'+(kind!=='q'?'<button type="button" data-nav="basket">Basket<span id="basket-count" class="basket-count" hidden></span></button>':'')+'<button type="button" data-nav="requests" aria-label="My requests">Requests</button><button type="button" data-nav="details">Details</button></nav>'
 +'<footer class="wrap"><div id="lang-slot" class="lang-slot"></div><p>Tentaship Digital Commerce · Version '+esc(snap.version)+'</p></footer></body></html>';
}
