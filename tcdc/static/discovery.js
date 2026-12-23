'use strict';(()=>{const $=id=>document.getElementById(id);
const CODES=['UG','KE','TZ','RW','NG','GH','ZA','EG','ET','CM','SN','CI','MA','US','GB','AE','IN','CA','FR','DE'];
const CATS=[['Food','food','M7 3v8M5 3v5a2 2 0 0 0 4 0V3M17 3c-2 2-2 6 0 8v10'],['Fashion','fashion','M8 3 3 7l3 3 2-1v12h8V9l2 1 3-3-5-4a4 4 0 0 1-8 0z'],['Beauty','beauty','M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z'],['Electronics','electronics','M8 2h8a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM11 18h2'],['Home','home','M4 12V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4M3 12h18v5H3zM6 17v2M18 17v2'],['Services','@services','M14 6a4 4 0 0 0 4 4l-9 9a2 2 0 0 1-3-3l9-9a4 4 0 0 0-1-1z'],['Groceries','grocer','M3 9h18l-2 11H5zM8 9l3-5M16 9l-3-5'],['More','@more','M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z']];
let generation=0,cursor=null,filters=null,busy=false,cat='';
function node(t,x,c){const n=document.createElement(t);if(x!=null)n.textContent=x;if(c)n.className=c;return n}
function link(l,p,c){const a=node('a',l,c);a.href=p;return a}
function svg(d){const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');s.setAttribute('class','dsc-ico');const p=document.createElementNS('http://www.w3.org/2000/svg','path');p.setAttribute('d',d);s.append(p);return s}
let names;try{names=new Intl.DisplayNames(['en'],{type:'region'})}catch{names={of:c=>c}}
const countryName=c=>{try{return names.of(c)||c}catch{return c}};
const sel=$('country');sel.append(new Option('All countries',''));for(const c of CODES.slice().sort((a,b)=>countryName(a).localeCompare(countryName(b))))sel.append(new Option(countryName(c),c));
const saved=new URLSearchParams(location.search);
const grid=$('cats-grid');for(const [label,key,d] of CATS){const b=node('button','','dsc-cat');b.type='button';b.dataset.cat=key;b.append(svg(d),node('span',label));b.setAttribute('aria-pressed','false');b.onclick=()=>pick(key,b);grid.append(b)}
function pick(key,btn){if(key==='@more'){const f=$('filters');f.hidden=false;$('toggle-filters').setAttribute('aria-expanded','true');$('activity').focus();return}
 const on=cat!==key;cat=on?key:'';for(const b of grid.children)b.setAttribute('aria-pressed',String(on&&b===btn));
 if(key==='@services'){$('activity').value=on?'services':'';$('q').value=''}else{if($('activity').value==='services'&&!on)$('activity').value='';$('q').value=on?key:''}
 load(true);$('discover').scrollIntoView({behavior:'smooth'})}
$('toggle-filters').onclick=()=>{const f=$('filters'),o=f.hidden;f.hidden=!o;$('toggle-filters').setAttribute('aria-expanded',String(o))};
function clearAll(){cat='';for(const b of grid.children)b.setAttribute('aria-pressed','false');$('q').value='';sel.value='';$('activity').value='';$('model').value='';load(true)}
$('clear').onclick=clearAll;$('empty-clear').onclick=clearAll;
function card(b){const a=node('article','','panel dsc-card');const top=node('div','','dsc-top-row');top.append(node('span',(b.name||'?').trim().charAt(0).toUpperCase(),'dsc-avatar'));const h=node('div');const h3=node('h3');h3.append(link(b.name,b.path));h.append(h3,node('p',countryName(b.country)+' · '+b.operating_model.replaceAll('_',' ')+' · '+b.activity,'dsc-meta'));top.append(h);a.append(top);
 if(b.items.length){const l=node('ul','','dsc-chips');for(const i of b.items){const li=node('li');li.append(link(i.name,i.path));l.append(li)}a.append(l)}
 a.append(link('Open menu',b.path,'dsc-open'));return a}
async function load(reset){if(!reset&&busy)return;if(reset){generation++;cursor=null;$('results').replaceChildren();$('empty').hidden=true;filters=new URLSearchParams({q:$('q').value.trim(),country:sel.value,activity:$('activity').value,model:$('model').value});if([...filters.values()].some(Boolean)&&location.hash!=='#discover'){history.replaceState(null,'','#discover');window.dispatchEvent(new Event('hashchange'))}}
 const g=generation,p=new URLSearchParams(filters);if(cursor)p.set('after',cursor);busy=true;$('more').hidden=true;$('status').textContent='Searching…';
 try{const r=await fetch('/api/v1/public/discovery?'+p,{cache:'no-store'}),d=await r.json();if(g!==generation)return;if(!r.ok)throw Error(d.error==='invalid_discovery_filter'?'Those filters could not be used. Clear them and try again.':'Search is unavailable right now. Please try again.');
  for(const b of d.items)$('results').append(card(b));cursor=d.next_cursor;$('more').hidden=!cursor;const n=$('results').children.length;$('empty').hidden=n>0;
  $('status').textContent=n+(n===1?' business found.':' businesses found.')+(cursor?' More results may be available.':'')}
 catch(e){if(g===generation){$('status').textContent=e.message;$('empty').hidden=true}}finally{if(g===generation)busy=false}}
$('search').onsubmit=e=>{e.preventDefault();cat='';for(const b of grid.children)b.setAttribute('aria-pressed','false');load(true)};
$('filters').onsubmit=e=>{e.preventDefault();load(true)};sel.onchange=()=>load(true);$('more').onclick=()=>load(false);
if(saved.get('q'))$('q').value=saved.get('q').slice(0,120);load(true)})();
