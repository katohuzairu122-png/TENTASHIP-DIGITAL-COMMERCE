// Test-only: makes a synthetic PCOM business publicly reachable the way a completed review would (approval, profile publication, published version, storefront binding).
import {approve} from './approval-fixture.mjs';
export async function publishPersonal(db,b,cat,entries=[]){
 const ts=Math.floor(Date.now()/1000),u=(await db.prepare('SELECT user_id FROM memberships WHERE business_id=?').bind(b).first('user_id'));
 await approve(db,b);
 await db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1 WHERE business_id=?').bind(b).run();
 await db.prepare('INSERT INTO catalogue_versions VALUES (?,?,1,?,?,?)').bind(b,cat,JSON.stringify({id:cat,name:'Menu',entries,groups:[],storefront:{}}),ts,u).run();
 await db.prepare("UPDATE catalogues SET status='published',public_version=1 WHERE business_id=? AND id=?").bind(b,cat).run();
 await db.prepare("INSERT INTO pcom_storefronts VALUES (?,?,1,?,?)").bind(b,cat,'shop-'+b.slice(0,8),ts).run();
}
export const setState=(db,b,cat,state)=>state==='suspended'?db.prepare('UPDATE pcom_profiles SET publication=0 WHERE business_id=?').bind(b).run():state==='withdrawn'?db.prepare("UPDATE catalogues SET status='draft' WHERE business_id=? AND id=?").bind(b,cat).run():state==='live'?db.batch([db.prepare('UPDATE pcom_profiles SET publication=1 WHERE business_id=?').bind(b),db.prepare("UPDATE catalogues SET status='published' WHERE business_id=? AND id=?").bind(b,cat)]):Promise.reject(Error('state'));
