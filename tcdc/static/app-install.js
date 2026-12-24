'use strict';
if (window.isSecureContext && 'serviceWorker' in navigator && window.top === window.self) {
 window.addEventListener('load', () => { navigator.serviceWorker.register('/app-sw.js', {scope:'/'}).catch(() => { /* Browsing remains available when installation is unavailable. */ }); }, {once:true});
}
