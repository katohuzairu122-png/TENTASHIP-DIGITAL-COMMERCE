"""Validated public product detail documents; no transaction or remote media fetching."""
import json, re
from urllib.parse import urlsplit
from .identity import Fault, write, audit
from .db import connect

# Explicit provisional currency allowlist; amounts are integer minor units.
CURRENCIES={'USD':2,'EUR':2,'GBP':2,'KWD':3,'UGX':0,'AED':2,'SAR':2,'QAR':2,'JPY':0,'INR':2,'BDT':2,'KES':2}
MAX_AMOUNT=10**12

def fail(code='invalid_product_details'): raise Fault(400,code)
def obj(v,keys):
    if not isinstance(v,dict) or set(v)-set(keys): fail()
    return v
def text(v,maxlen,empty=False):
    if not isinstance(v,str) or len(v)>maxlen or (not empty and not v.strip()) or any(ord(c)<32 or 0xD800<=ord(c)<=0xDFFF for c in v): fail()
    return v.strip()
def arr(v,limit):
    if not isinstance(v,list) or len(v)>limit: fail()
    return v
def integer(v,lo,hi):
    if type(v) is not int or not lo<=v<=hi: fail('invalid_price_or_quantity')
    return v
def pairs(v,limit=20):
    if not isinstance(v,dict) or len(v)>limit: fail()
    result={}; seen=set()
    for k,val in v.items():
        key=text(k,64); canon=key.casefold()
        if canon in seen: fail('duplicate_attribute')
        seen.add(canon); result[key]=text(val,300)
    return result

def price(v):
    if v is None: return None
    obj(v,('currency','amount_minor','discount_minor','bulk'))
    cur=v.get('currency');
    if not isinstance(cur,str) or cur not in CURRENCIES: fail('unsupported_currency')
    amount=integer(v.get('amount_minor'),0,MAX_AMOUNT); disc=v.get('discount_minor')
    if disc is not None: disc=integer(disc,0,amount)
    previous=disc if disc is not None else amount; qty=1; tiers=[]
    for t in arr(v.get('bulk',[]),10):
        obj(t,('min_quantity','unit_amount_minor')); q=integer(t.get('min_quantity'),2,1000000); a=integer(t.get('unit_amount_minor'),0,previous)
        if q<=qty: fail('invalid_bulk_order')
        tiers.append({'min_quantity':q,'unit_amount_minor':a}); qty=q; previous=a
    return {'currency':cur,'minor_unit_digits':CURRENCIES[cur],'amount_minor':amount,'discount_minor':disc,'bulk':tiers}

def media(v):
    result=[]; seen=set()
    for m in arr(v,8):
        obj(m,('kind','url','alt')); kind=m.get('kind'); url=text(m.get('url'),600)
        if kind not in ('image','video'): fail('invalid_media_kind')
        try:
            u=urlsplit(url)
            valid=u.scheme=='https' and u.hostname and '.' in u.hostname and not u.username and not u.password and not u.query and not u.fragment and u.port in (None,443) and not any(x.isspace() or x=='\\' for x in url)
        except ValueError: valid=False
        if kind=='image' and re.fullmatch(r'/media/[a-f0-9]{32}',url): valid=True
        if not valid or url in seen: fail('invalid_media_reference')
        seen.add(url); result.append({'kind':kind,'url':url,'alt':text(m.get('alt',''),200,kind=='video')})
    return result

def production_policy(value):
    if value is None:return None
    obj(value,('mode','lead_time_days','max_quantity'))
    if set(value)!={'mode','lead_time_days','max_quantity'} or value['mode']!='made_to_order':fail('invalid_production_policy')
    return {'mode':'made_to_order','lead_time_days':integer(value['lead_time_days'],1,365),'max_quantity':integer(value['max_quantity'],1,100)}

def normalize(data):
    obj(data,('description','sku','specifications','attributes','variants','media','price','production'))
    p=price(data.get('price')); variants=[]; codes=set(); combinations=set()
    for v in arr(data.get('variants',[]),30):
        obj(v,('sku','options','amount_minor'))
        sku=text(v.get('sku'),64); options=pairs(v.get('options'),8)
        if not options: fail('variant_options_required')
        canonical=tuple(sorted((k.casefold(),x.casefold()) for k,x in options.items()))
        if sku.casefold() in codes or canonical in combinations: fail('duplicate_variant')
        codes.add(sku.casefold()); combinations.add(canonical)
        a=v.get('amount_minor')
        if a is not None:
            if p is None: fail('variant_currency_required')
            a=integer(a,0,MAX_AMOUNT)
        variants.append({'sku':sku,'options':options,'amount_minor':a})
    sku=text(data.get('sku',''),64,True)
    if sku and sku.casefold() in codes: fail('duplicate_variant')
    result={'description':text(data.get('description',''),3000,True),'sku':sku,'specifications':pairs(data.get('specifications',{})), 'attributes':pairs(data.get('attributes',{})), 'variants':variants,'media':media(data.get('media',[])),'price':p}
    production=production_policy(data.get('production'))
    if production:result['production']=production
    if len(json.dumps(result,ensure_ascii=True))>16000: fail('details_too_large')
    return result

class Products:
    def __init__(self,path): self.path=path
    def get(self,u,b,k,e):
        from .catalogue import Catalogue
        cat=Catalogue(self.path)
        with connect(self.path) as c:
            c.execute('BEGIN'); cat.auth(c,u,b); cat.get(c,b,k); self.require(c,b,k,e)
            row=c.execute('SELECT details FROM product_details WHERE business_id=? AND catalogue_id=? AND entry_id=?',(b,k,e)).fetchone()
            return {'entry_id':e,'details':json.loads(row[0]) if row else None}
    def require(self,c,b,k,e):
        if not c.execute('SELECT 1 FROM catalogue_entries WHERE business_id=? AND catalogue_id=? AND id=?',(b,k,e)).fetchone(): raise Fault(404,'not_found')
    def replace(self,u,b,k,e,data):
        from .catalogue import Catalogue
        cat=Catalogue(self.path)
        with write(self.path) as c:
            cat.auth(c,u,b); r=cat.editable(c,b,k); self.require(c,b,k,e)
            if type(data.get('expected_revision')) is not int: raise Fault(400,'revision_required')
            if data['expected_revision']!=r['revision']: raise Fault(409,'stale_revision')
            obj(data,('expected_revision','details')); d=normalize(data.get('details'))
            from .inventory import protect_details
            if d.get('production'):
                row=c.execute('SELECT kind FROM catalogue_entries WHERE business_id=? AND catalogue_id=? AND id=?',(b,k,e)).fetchone()
                if row['kind']!='product':raise Fault(409,'production_product_required')
            protect_details(c,b,k,e,d)
            from .media import validate_refs
            validate_refs(c,b,k,e,d)
            c.execute('INSERT INTO product_details VALUES (?,?,?,?) ON CONFLICT(business_id,catalogue_id,entry_id) DO UPDATE SET details=excluded.details',(b,k,e,json.dumps(d,ensure_ascii=True,separators=(',',':'))))
            cat.bump(c,b,k); audit(c,b,u,'product.details.replace',e)
            return {'entry_id':e,'details':d,'revision':r['revision']+1}
