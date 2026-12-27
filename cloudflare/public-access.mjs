// Public production edge boundary. This is transport validation, NOT application
// authorization: merchant sessions, tenant checks, and named institutional MFA
// remain enforced by the existing D1 route handlers.
export const PUBLIC_HOST = 'tentaship.uk';
const IP4=/^(?:\d{1,3}\.){3}\d{1,3}$/;
const IP6=/^[0-9a-fA-F:]{2,45}$/;
export function publicConfig(env){
  if(env.TCDC_ENVIRONMENT!=='production'||env.TCDC_RUNTIME!=='public-production-v1'
    ||env.TCDC_EXPIRY_ENABLED!=='0'||env.TCDC_PUBLIC_HOST!==PUBLIC_HOST
    ||!/^[a-f0-9]{32}$/.test(env.TCDC_NAMESPACE??''))throw Error('public_production_configuration_required');
  return {host:PUBLIC_HOST,namespace:env.TCDC_NAMESPACE};
}
export function createPublicBoundary(env){
  const cfg=publicConfig(env),origin='https://'+cfg.host;
  return async req=>{
    try{
      const url=new URL(req.url);
      if(url.origin!==origin||url.username||url.password) return null;
      if(!['GET','HEAD','POST','PUT','PATCH','DELETE'].includes(req.method))return null;
      // A browser mutation must be same-origin. Do not use Access cookies
      // or take authorization from CF-Connecting-IP; it is only a throttle key.
      if(!['GET','HEAD'].includes(req.method)
        &&(req.headers.get('origin')!==origin
          ||req.headers.get('sec-fetch-site')==='cross-site'))return null;
      const ip=req.headers.get('cf-connecting-ip');
      if(typeof ip!=='string'||ip.length>45||!(IP4.test(ip)||IP6.test(ip)))return null;
      if(IP4.test(ip)&&ip.split('.').some(o=>Number(o)>255))return null;
      const digest=await crypto.subtle.digest('SHA-256',
        new TextEncoder().encode(cfg.namespace+'|'+ip));
      return 'public:'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    }catch{return null;}
  };
}
