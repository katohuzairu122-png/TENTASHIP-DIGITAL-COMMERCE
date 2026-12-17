"""Guest commerce preparation against the current public projection. No orders or payments."""
import json,re
from .catalogue import Catalogue
from .qr import QR
from .storefront import esc,money,normalize,DEFAULT
from .products import CURRENCIES
from .identity import Fault
from .catalogue_api import body

ROUTE=re.compile(r'/(commerce|api/v1/public/commerce)/(store|q)/([a-f0-9]{32})(?:/(quote))?')

def snapshot(config,kind,key):
    return Catalogue(config.database).public(key) if kind=='store' else QR(config.database).resolve(key,False)

def quote(s,d):
    if set(d)!={'version','lines'} or type(d['version']) is not int or not isinstance(d['lines'],list) or not 1<=len(d['lines'])<=50: raise Fault(400,'invalid_basket')
    if d['version']!=s['version']: raise Fault(409,'publication_changed')
    if not normalize(s.get('storefront',DEFAULT))['show_prices']: raise Fault(409,'prices_not_displayed')
    entries={e['id']:e for e in s['entries']}; seen=set(); totals={}; lines=[]
    for l in d['lines']:
        if not isinstance(l,dict) or set(l)!={'entry_id','variant_sku','quantity'} or not isinstance(l['entry_id'],str) or not (l['variant_sku'] is None or isinstance(l['variant_sku'],str)) or type(l['quantity']) is not int or not 1<=l['quantity']<=100: raise Fault(400,'invalid_line')
        k=(l['entry_id'],l['variant_sku']); n=l['quantity']
        if k in seen: raise Fault(400,'duplicate_line')
        seen.add(k); e=entries.get(k[0]); detail=(e or {}).get('details') or {}; p=detail.get('price')
        if not e: raise Fault(404,'entry_not_found')
        if not p: raise Fault(409,'price_on_request')
        variants=detail.get('variants',[]); v=next((x for x in variants if x['sku']==k[1]),None)
        if (variants and not v) or (not variants and k[1] is not None): raise Fault(400,'invalid_variant')
        unit=p['discount_minor'] if p['discount_minor'] is not None else p['amount_minor']
        if v and v['amount_minor'] is not None: unit=v['amount_minor']
        else:
            for tier in p['bulk']:
                if n>=tier['min_quantity']: unit=tier['unit_amount_minor']
        cur=p['currency']; subtotal=unit*n; totals[cur]=totals.get(cur,0)+subtotal
        line={**l,'name':e['name'],'options':v['options'] if v else {},'currency':cur,'unit_amount_minor':unit,'subtotal_minor':subtotal}
        from .products import production_policy
        production=production_policy(detail.get('production'))
        if production:
            if e['kind']!='product' or n>production['max_quantity']:raise Fault(409,'production_quantity_limit')
            line['production']=production
        lines.append(line)
    return {'version':s['version'],'lines':lines,'totals':[{'currency':c,'amount_minor':v,'minor_unit_digits':CURRENCIES[c]} for c,v in sorted(totals.items())],'status':'estimate_only','order_created':False,'stock_reserved':False,'tax_and_fulfilment_included':False}

def render(s,kind,key,ordering=False,quantity_rules=None,checkout=None):
    from .media import image_markup
    design=normalize(s.get('storefront',DEFAULT)); show=design['show_prices']; cards=[]
    quantity_rules=quantity_rules or {}
    for e in s['entries']:
        rule=quantity_rules.get(e['id']); rule_text=(f'<p>Minimum {rule[0]} units per variant; multiples of {rule[1]}.</p>' if rule else '')
        d=e.get('details') or {}; p=d.get('price'); variants=d.get('variants',[])
        production=d.get('production')
        if production:rule_text+=f'<p>Made to order: estimated {production["lead_time_days"]} calendar days from merchant acceptance; maximum {production["max_quantity"]} units per variant. Not a stock reservation.</p>'
        desc=d.get('description','') if design['show_descriptions'] else ''; specs=d.get('specifications',{}); attrs=d.get('attributes',{})
        info={'entry_id':e['id'],'name':e['name'],'kind':e['kind'],'category_id':e['category_id'] or '','description':desc,'specifications':specs,'attributes':attrs,'price':money(p) if show else 'Not displayed','variants':[{'sku':v['sku'],'options':v['options']} for v in variants]}
        opt=''.join('<option value="'+esc(v['sku'])+'">'+esc(', '.join(f'{k}: {x}' for k,x in v['options'].items()))+'</option>' for v in variants)
        props=''.join('<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>' for k,v in {**attrs,**specs}.items())
        add=('<label>Option<select class="variant"><option value="">Select an option</option>'+opt+'</select></label>' if opt else '')+'<button class="add" type="button">Add to basket</button>' if p and show else '<p>Ask the business for pricing.</p>'
        cards.append(f'<article class="item commerce-item" data-info="{esc(json.dumps(info,ensure_ascii=True))}">{image_markup(d)}<p class="eyebrow">{esc(e["kind"])}</p><h2>{esc(e["name"])}</h2><p>{esc(desc)}</p>'+ (f'<p class="price">{esc(money(p))}</p>' if show else '')+(f'<details><summary>Specifications and attributes</summary><dl>{props}</dl></details>' if props else '')+'<label><input type="checkbox" class="compare"> Compare</label>'+rule_text+add+'</article>')
    groups=''.join('<option value="'+esc(g['id'])+'">'+esc(g['name'])+'</option>' for g in s['groups'] if g['kind']=='category')
    endpoint=f'/api/v1/public/commerce/{kind}/{key}/quote'
    order_controls='<section class="panel" aria-labelledby="order-title"><h2 id="order-title">Order request</h2><p>Review an estimate before requesting an order. Merchant acceptance is required. No payment is taken. Keep this tab open to track your request.</p><button id="submit-order" type="button" disabled>Submit order request</button><button id="track-order" type="button">Refresh order status</button><button id="cancel-order" type="button" disabled>Cancel submitted request</button><p id="order-status" role="status"></p><p id="tracking-key"></p><p><a href="/track-order">Independent order tracking page</a></p></section>' if ordering else ''
    mode_controls=''
    if checkout:
        endpoint='/api/v1/public/pcom/storefront/'+checkout['business_id']+'/quote'
        modes=''.join('<option value="'+m+'">'+label+'</option>' for m,label in [('collection','Cash on collection'),('delivery','Cash on delivery (fee shown in estimate)')] if checkout[m])
        mode_controls='<label for="checkout-mode">Fulfilment and payment</label><select id="checkout-mode">'+modes+'</select><p>Local demonstration only. No tax calculation, live payment or Mobile Money. Collection handover details must be agreed with the merchant.</p>'
        if checkout.get('delivery_zones'):
            options=''.join('<option value="'+esc(z['code'])+'">'+esc(z['label'])+' ('+esc(z['code'])+')</option>' for z in checkout['delivery_zones'])
            mode_controls+='<label for="delivery-zone">Delivery zone (merchant verifies destination)</label><select id="delivery-zone"><option value="">Select for delivery</option>'+options+'</select>'
        fields='<label for="customer-name">Customer name</label><input id="customer-name" maxlength="100" autocomplete="name"><label for="customer-phone">Contact phone (international format)</label><input id="customer-phone" type="tel" maxlength="20" autocomplete="tel"><label for="delivery-destination">Delivery destination (leave blank for collection)</label><input id="delivery-destination" maxlength="240" autocomplete="off"><label><input id="checkout-consent" type="checkbox"> I agree to the displayed local amount, selected payment and fulfilment method.</label>'
        order_controls=order_controls.replace('<button id="submit-order"',fields+'<button id="submit-order"')
    return f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{esc(s['name'])} | Browse and basket</title><link rel="stylesheet" href="/assets/storefront.css"><script defer src="/assets/commerce.js"></script></head><body class="{design['template']} {design['palette']}"><a class="skip" href="#main">Skip to catalogue</a><header class="hero"><div class="wrap"><p class="eyebrow">{esc(design['brand_name'] or s['name'])}</p><h1>{esc(s['name'])}</h1><p>{esc(s.get('qr_context',''))}</p><p>Guest browsing · {'Order requests enabled' if ordering else 'Basket preparation only'}</p></div></header><main id="main" class="wrap" tabindex="-1" data-version="{s['version']}" data-endpoint="{endpoint}"><p><a href="/{kind}/{key}">Return to catalogue</a> · <a href="/requests/{kind}/{key}">Reservations and quotations</a></p><label for="search">Search products and services</label><input id="search" type="search" maxlength="120"><label for="category">Category</label><select id="category"><option value="">All categories</option>{groups}</select><label for="kind">Item type</label><select id="kind"><option value="">All items</option><option value="product">Products</option><option value="service">Services</option></select><p id="results" role="status"></p><div class="items">{''.join(cards)}</div><section class="panel" aria-labelledby="compare-title"><h2 id="compare-title">Compare items (up to 3)</h2><div id="comparison"></div></section><section class="panel" aria-labelledby="basket-title"><h2 id="basket-title">Your guest basket</h2><p>Prices are estimates. Stock, tax, delivery and fulfilment are not confirmed. No account, order, payment or reservation is created.</p><div id="basket"></div>{mode_controls}<button id="estimate" type="button" class="primary">Prepare guest checkout estimate</button><button id="clear" type="button">Clear basket</button><p id="status" role="status" aria-live="polite"></p><div id="estimate-result"></div></section>{order_controls}<noscript>JavaScript is required for search, comparison and basket preparation. Published items remain visible above.</noscript></main><footer class="wrap">Powered by Tentaship · Publication {s['version']}</footer></body></html>'''

def dispatch(config,e,path,method):
    if path=='/assets/commerce.js':
        from pathlib import Path
        if method not in ('GET','HEAD'): return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','GET, HEAD')]
        return '200 OK',(Path(__file__).parent/'static'/'commerce.js').read_text(),[('X-TCDC-Content-Type','text/javascript; charset=utf-8')]
    m=ROUTE.fullmatch(path)
    if not m: return None
    area,kind,key,action=m.groups(); isquote=area.startswith('api/') and action=='quote'; ispage=area=='commerce' and not action
    if not (isquote or ispage): return '404 Not Found',{'error':'not_found'},[]
    allowed=('POST',) if isquote else ('GET','HEAD')
    if method not in allowed: return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        s=snapshot(config,kind,key)
        from .orders import context,enabled
        from .db import connect
        with connect(config.database) as c:
            c.execute('BEGIN'); ctx=context(c,kind,key)
            if isquote:
                from .operations import quantity_guard
                estimate=quote(s,body(e)); quantity_guard(c,ctx['business_id'],ctx['catalogue_id'],estimate['lines']); return '200 OK',estimate,[]
            from .pcom_checkout import requires_checkout
            ordering=enabled(c,ctx['business_id'],ctx['catalogue_id']) and not requires_checkout(c,ctx['business_id'],ctx['catalogue_id'])
            rules={r['entry_id']:(r['minimum'],r['multiple']) for r in c.execute('SELECT entry_id,minimum,multiple FROM industry_quantity_rules WHERE business_id=? AND catalogue_id=?',(ctx['business_id'],ctx['catalogue_id']))}
        return '200 OK',render(s,kind,key,ordering,rules),[]
    except Fault as ex:
        return f'{ex.status} '+{400:'Bad Request',404:'Not Found',409:'Conflict',415:'Unsupported Media Type'}[ex.status],{'error':ex.code},[]
