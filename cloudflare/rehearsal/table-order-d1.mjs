// Table-code ordering (provisional): a thin port over the EXISTING personal-storefront collection checkout. It adds table context only;
// estimate, consent, idempotency, limits, snapshot, receipt and merchant transitions are the existing engine. No payment, no new order family.
import {tableOrderContext} from './qr-d1.mjs';
import {estimatePersonalCheckout,submitTableCheckout} from './order-submit-d1.mjs';
import {recoverPersonalCheckout,checkoutView} from './checkout-finance-http-d1.mjs';
import {guestOrder} from './order-http-d1.mjs';
import {need} from './onboarding-d1.mjs';
export async function estimateTableOrder(db,qr,d,ip){
 const ctx=await tableOrderContext(db,qr);need(d&&d.mode==='collection','invalid_fulfilment');
 const est=await estimatePersonalCheckout(db,ctx.business_id,d,ip);
 return {...est,table:{context:ctx.context}};
}
export async function submitTableOrder(db,qr,d,ip){
 const ctx=await tableOrderContext(db,qr);need(d&&d.mode==='collection','invalid_fulfilment');
 const result=await submitTableCheckout(db,ctx,d,ip);
 return {...await guestOrder(db,d.request_token,result.id),checkout:await checkoutView(db,d.request_token,null,result.id),table:{context:ctx.context},created:result.created};
}
export async function recoverTableOrder(db,qr,secret,ip){
 const ctx=await tableOrderContext(db,qr);return recoverPersonalCheckout(db,ctx.business_id,secret,ip);
}
