// Cache policy for restricted deployments (staging and restricted/public production). Everything stays `no-store` (HTML pages, API, errors,
// private media) except static application assets under /assets/ (stylesheet, scripts, installable-app icons): they hold no private data,
// every revalidation still passes the Access boundary, and a short private cache keeps a page load from re-verifying and refetching ten
// files on each refresh or in-app navigation (UAT-FINAL-R01 item 01). `private` keeps shared caches out; the cache is the user's browser.
export const ASSET_MAX_AGE_SECONDS=300;
const STATIC_TYPE=/^(text\/css|text\/javascript|application\/javascript|image\/png)\b/i;
export function cacheControlFor(method,pathname,status,contentType){
 if(method==='GET'&&status===200&&typeof pathname==='string'&&pathname.startsWith('/assets/')&&!pathname.includes('..')&&STATIC_TYPE.test(contentType??''))return 'private, max-age='+ASSET_MAX_AGE_SECONDS;
 return 'no-store';
}

// UAT-FINAL-R01 item 04: static pages carry local-development wording and a STAGING / TEST badge. The Worker relabels ONLY its own static
// files (never merchant or guest content) for the environment it actually runs in. Production strips the badge and development notes and
// FAILS CLOSED if any staging or local wording survives, so a staging label can never reach a production page.
const BADGE='<span class="tcdc-brand-environment">STAGING / TEST</span>';
const NOTES=[
 ['Local development only. Use fictional account and contact information.','Staging environment. Use fictional account and contact information.','staging environment'],
 ['Développement local uniquement. Utilisez des informations de compte et de contact fictives.','Environnement de test (staging). Utilisez des informations de compte et de contact fictives.','staging fr'],
 ['للتطوير المحلي فقط. استخدم معلومات حساب واتصال وهمية.','بيئة اختبار (staging). استخدم معلومات حساب واتصال وهمية.','staging ar'],
 ['Local development environment. Payments and live commercial activation remain subject to authorization.','Staging environment. Payments and live commercial activation remain subject to authorization.',''],
 ['Synthetic local review only.','Staging review only.','']
];
const LEFTOVER=/STAGING \/ TEST|Local development|Synthetic local|Local synthetic|Développement local|للتطوير المحلي/;
export function relabelStatic(file,bytes,environment){
 if(!/\.(html|js)$/.test(file)||(environment!=='staging'&&environment!=='production'))return bytes;
 let text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 if(environment==='staging'){for(const [from,to] of NOTES)text=text.split(from).join(to);}
 else{text=text.split(BADGE).join('');for(const [from] of NOTES)text=text.split(from).join('');}
 if(environment==='production'&&LEFTOVER.test(text))throw Error('environment_label_leak');
 return new TextEncoder().encode(text).buffer;
}
export function environmentOf(env){
 if(env.TCDC_ENVIRONMENT==='staging')return 'staging';
 if(env.TCDC_ENVIRONMENT==='production')return 'production';
 return 'local';
}
