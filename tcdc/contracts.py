"""Bounded negotiated contract documents, using the existing immutable request/order history."""
from .requests import require,number,ref,string
from .inventory import canonical
from .products import production_policy,CURRENCIES

def request_lines(entries,raw):
    require(isinstance(raw,list) and 1<=len(raw)<=20,'invalid_contract_lines')
    lines=[];seen=set()
    for x in raw:
        require(isinstance(x,dict) and set(x)=={'entry_id','variant_sku','quantity'},'invalid_contract_line')
        e=entries.get(ref(x['entry_id']));require(e and e['kind'] in ('product','service'),'not_found',404)
        sku=x['variant_sku'];require(sku is None or isinstance(sku,str),'invalid_variant')
        vs=(e.get('details') or {}).get('variants',[]);v=next((v for v in vs if v['sku']==sku),None)
        require(bool(v) if vs else sku is None,'invalid_variant')
        key=(e['id'],(sku or '').casefold());require(key not in seen,'duplicate_line');seen.add(key)
        lines.append({'entry_id':e['id'],'name':e['name'],'kind':e['kind'],'quantity':number(x['quantity'],1,100 if e['kind']=='service' else 1000000),'variant_sku':sku,'options':v['options'] if v else {}})
    return lines

def payload_lines(p):
    return p['lines'] if 'lines' in p else [p]

def offer_amounts(p,o):
    lines=payload_lines(p)
    if 'lines' not in p:
        require('line_amounts_minor' not in o,'invalid_contract_amounts')
        return [o['amount_minor']]
    amounts=o.get('line_amounts_minor')
    require(isinstance(amounts,list) and len(amounts)==len(lines),'invalid_contract_amounts')
    amounts=[number(x,0,10**12) for x in amounts]
    require(sum(amounts)==o['amount_minor'],'contract_total_mismatch')
    return amounts

def estimate(c,r,s,p,offer):
    b,k=r['business_id'],r['catalogue_id'];entries={e['id']:e for e in s['entries']}
    lines=[];amounts=offer_amounts(p,offer);cur=offer['currency']
    for requested,amount in zip(payload_lines(p),amounts):
        entry=entries.get(requested['entry_id'])
        require(entry and entry['kind'] in ('product','service') and requested.get('kind',entry['kind'])==entry['kind'],'quote_requires_manual_review',409)
        detail=entry.get('details') or {};vs=detail.get('variants',[]);sku=requested.get('variant_sku')
        v=next((v for v in vs if v['sku']==sku),None)
        require((bool(v) and requested.get('options')==v['options']) if vs else sku is None,'quote_requires_manual_review',409)
        n=requested['quantity'];require(1<=n<=1000000,'quote_requires_manual_review',409)
        if entry['kind']=='service':
            require(n<=100,'service_quantity_limit',409)
        elif n>100:
            item=c.execute('SELECT id FROM inventory_items WHERE business_id=? AND catalogue_id=? AND entry_id=? AND variant_key=?',(b,k,entry['id'],(sku or '').casefold())).fetchone()
            require(item and r['branch_id'] and c.execute('SELECT 1 FROM inventory_stock WHERE business_id=? AND branch_id=? AND item_id=?',(b,r['branch_id'],item['id'])).fetchone(),'wholesale_stock_tracking_required',409)
        base,extra=divmod(amount,n)
        line={'entry_id':entry['id'],'variant_sku':sku,'quantity':n,'name':entry['name'],'options':v['options'] if v else {},'currency':cur,'unit_amount_minor':base,'subtotal_minor':amount}
        if entry['kind']=='service':
            line['service_contract']={'schedule_reserved':False,'execution':'merchant_managed'}
        production=production_policy(detail.get('production'))
        if production:
            require(n<=production['max_quantity'],'production_quantity_limit',409);line['production']=production
        if extra:line.update(unit_price_remainder_minor=extra,unit_price_allocation='first_units_plus_one_minor')
        lines.append(line)
    from .operations import quantity_guard
    quantity_guard(c,b,k,lines)
    return {'version':s['version'],'lines':lines,'totals':[{'currency':cur,'amount_minor':offer['amount_minor'],'minor_unit_digits':CURRENCIES[cur]}],'status':'estimate_only','order_created':False,'stock_reserved':False,'tax_and_fulfilment_included':False,'quotation':{'request_id':r['id'],'accepted_offer':offer,'requirements':p['requirements'],'pricing_basis':'accepted_negotiated_offer'}}

def allocation_valid(est):
    lines=est.get('lines',[]);totals=est.get('totals',[]);offer=est['quotation']['accepted_offer']
    if not 1<=len(lines)<=20 or len(totals)!=1:return False
    total=totals[0];amounts=offer.get('line_amounts_minor',[offer['amount_minor']])
    if len(amounts)!=len(lines) or sum(amounts)!=offer['amount_minor'] or total['amount_minor']!=offer['amount_minor'] or total['currency']!=offer['currency']:return False
    seen=set()
    for line,amount in zip(lines,amounts):
        n=line['quantity'];base=line['unit_amount_minor'];extra=line.get('unit_price_remainder_minor',0);key=(line['entry_id'],(line['variant_sku'] or '').casefold())
        if key in seen:return False
        seen.add(key)
        if not (type(n) is int and n>0 and type(base) is int and base>=0 and type(extra) is int and 0<=extra<n and
            (line.get('unit_price_allocation')=='first_units_plus_one_minor' if extra else 'unit_price_allocation' not in line) and
            base*n+extra==line['subtotal_minor']==amount and line['currency']==total['currency']):return False
    return True
