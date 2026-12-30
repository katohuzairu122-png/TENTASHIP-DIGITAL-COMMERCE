'use strict';
if (window.isSecureContext && 'serviceWorker' in navigator && window.top === window.self) {
 window.addEventListener('load', () => { navigator.serviceWorker.register('/app-sw.js', {scope:'/'}).catch(() => { /* Browsing remains available when installation is unavailable. */ }); }, {once:true});
}

// Loading indicator: the brand mark with its surrounding dots turning, shown while the page waits for the server.
(()=>{if(window.tcdcLoader||!window.fetch)return;window.tcdcLoader=true;let waiting=0,timer=0,box=null;const original=window.fetch.bind(window);
 function show(){const mark=document.querySelector('.tcdc-brand-mark');if(!mark||!document.body)return;if(!box){box=document.createElement('div');box.className='tcdc-loader';box.setAttribute('role','status');box.setAttribute('aria-label','Loading');const copy=mark.cloneNode(true);copy.setAttribute('width','76');copy.setAttribute('height','76');box.append(copy);document.body.append(box);}box.hidden=false;}
 window.fetch=(...args)=>{if(++waiting===1)timer=setTimeout(show,250);return original(...args).finally(()=>{if(--waiting===0){clearTimeout(timer);if(box)box.hidden=true;}});};
})();
