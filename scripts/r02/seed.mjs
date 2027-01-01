import {APPROVE_SQL} from '../../cloudflare/rehearsal/approval-fixture.mjs';
// Seeds a synthetic menu through the REAL authoring routes (nothing written directly except the synthetic operator approval).
export async function seed({call,tk,b,br,biz,img,db}){
  const cat=(await call(biz+'/catalogues','POST',{name:'Our menu'},tk,201)).id,cp=biz+'/catalogues/'+cat;
  const rev=async()=>(await call(cp,'GET',undefined,tk,200)).revision;
  const items=[['Cappuccino','Espresso with steamed milk.',1500,'In stock',20,'cappuccino'],['Butter croissant','Freshly baked pastry.',750,'In stock',null,'croissant'],['Iced latte','Cold milk and espresso.',1750,'Temporarily unavailable',0,'iced-latte'],['Custom cake','Made to your requirements.',null,'Made to order',null,'cake']];
  const out={catalogue:cat,entries:{}};
  for(const [name,desc,price,avail,qty,pic] of items){
    const e=(await call(cp+'/entries','POST',{name,kind:'product'},tk,201)).id;out.entries[name]=e;
    await call(cp+'/entries/'+e+'/details','PUT',{expected_revision:await rev(),details:{description:desc,...(price===null?{}:{price:{currency:'KWD',amount_minor:price}}),specifications:{Availability:avail}}},tk,200);
    await call(cp+'/entries/'+e+'/images','POST',{expected_revision:await rev(),alt:name,base64:img(pic)},tk,201);
    if(qty!==null)await call(biz+'/branches/'+br+'/inventory','POST',{catalogue_id:cat,entry_id:e,on_hand:qty,threshold:1},tk,201);
  }
  // Optional load fixture for performance measurement only: R02_EXTRA_ITEMS=N adds N synthetic priced products with the same picture. Default seed is unchanged.
  const extra=Math.min(Number(process.env.R02_EXTRA_ITEMS||0)||0,500);
  for(let i=1;i<=extra;i++){
    const e=(await call(cp+'/entries','POST',{name:'Synthetic item '+String(i).padStart(3,'0'),kind:'product'},tk,201)).id;
    await call(cp+'/entries/'+e+'/details','PUT',{expected_revision:await rev(),details:{description:'Synthetic load item '+i+'.',price:{currency:'KWD',amount_minor:500+i},specifications:{Availability:'In stock'}}},tk,200);
    await call(cp+'/entries/'+e+'/images','POST',{expected_revision:await rev(),alt:'Synthetic item '+i,base64:img('cappuccino')},tk,201);
  }
  await db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1,requests=1 WHERE business_id=?').bind(b).run();await db.prepare(APPROVE_SQL).bind(b).run();
  await call(biz+'/pcom/storefront','PUT',{catalogue_id:cat,alias:'coffee-house',expected_revision:(await call(biz+'/pcom/storefront','GET',undefined,tk,200)).revision},tk,200);
  await call(cp+'/publish','POST',{expected_revision:await rev()},tk,200);
  await call(cp+'/ordering','PUT',{enabled:true},tk,200);
  await call(cp+'/request-modes','PUT',{kind:'quote',enabled:true},tk,200);
  return out;
}
