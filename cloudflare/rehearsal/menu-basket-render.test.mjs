// TCDC-CUSTOMER-ORDER-R01 block 2: the menu offers a direct "Add to basket" only for plain priced products while ordering is open.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderMenuPage} from './menu-page-d1.mjs';
const price={currency:'KWD',amount_minor:1500,minor_unit_digits:3};
const E=(id,name,details,kind='product')=>({id:id.repeat(32).slice(0,32),name,kind,category_id:null,details});
const snap={id:'c'.repeat(32),version:3,name:'Cafe',groups:[],storefront:{},entries:[
 E('a','Plain',{price,specifications:{Availability:'In stock'}}),
 E('b','Has options',{price,variants:[{sku:'S',options:{Size:'S'}}]}),
 E('d','Made to order',{price,production:{days:2}}),
 E('e','Sold out',{price,specifications:{Availability:'Temporarily unavailable'}}),
 E('f','Quote only',{}),
 E('1','A service',{price},'service')]};
const B={endpoint:'/api/v1/public/commerce/store/'+'c'.repeat(32)+'/quote',href:'/commerce/store/'+'c'.repeat(32)};
test('add-to-basket appears only for plain, priced, available products when ordering is open',()=>{
 const html=renderMenuPage({snap,kind:'store',id:'c'.repeat(32),basket:B});
 assert.equal((html.match(/data-act="add"/g)||[]).length,1);
 const card=html.split('<article').find(x=>x.includes('>Plain<'));assert.ok(card.includes('Add to basket'));
 for(const n of ['Has options','Made to order','Sold out','Quote only','A service']){const c=html.split('<article').find(x=>x.includes('>'+n+'<'));assert.ok(!c.includes('Add to basket'),n);}
 assert.ok(html.includes('data-basket-endpoint="'+B.endpoint+'"')&&html.includes('data-basket-href="'+B.href+'"'));
 assert.ok(html.includes('id="basket-count"'));
});
test('no basket controls when ordering is closed, for QR pages or previews',()=>{
 for(const a of [{basket:null},{}]){const html=renderMenuPage({snap,kind:'shop',id:'c'.repeat(32),...a});assert.ok(!html.includes('data-act="add"')&&!html.includes('data-basket-endpoint'));}
});
test('price display off means no add action (server still prices every line)',()=>{
 const html=renderMenuPage({snap:{...snap,storefront:{show_prices:false}},kind:'store',id:'c'.repeat(32),basket:B});assert.ok(!html.includes('data-act="add"'));
});
