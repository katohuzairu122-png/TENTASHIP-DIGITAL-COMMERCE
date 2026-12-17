"""Merchant-defined geographic zone codes; no geocoding or location verification."""
import json,re
from .requests import require,number,string
from .products import CURRENCIES
from .db import table_exists

def normalize(raw):
    require(isinstance(raw,list) and len(raw)<=30,'invalid_delivery_zones')
    out=[];seen=set()
    for x in raw:
        require(isinstance(x,dict) and set(x)=={'code','label','currency','amount_minor'},'invalid_delivery_zone')
        code=x['code'];require(isinstance(code,str) and re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,31}',code) and code not in seen,'invalid_delivery_zone')
        require(isinstance(x['currency'],str) and x['currency'] in CURRENCIES,'invalid_currency')
        seen.add(code);out.append({'code':code,'label':string(x['label'],100),'currency':x['currency'],'amount_minor':number(x['amount_minor'],0,10**12)})
    return sorted(out,key=lambda x:x['code'])

def revision_at(c,b,rev):
    if not table_exists(c,'delivery_zone_revisions'):return None
    return c.execute('SELECT revision,zones FROM delivery_zone_revisions WHERE business_id=? AND revision<=? ORDER BY revision DESC LIMIT 1',(b,rev)).fetchone()

def selected(c,b,rev,mode,code):
    row=revision_at(c,b,rev);zones=json.loads(row['zones']) if row else []
    if mode!='delivery' or not zones:
        require(code is None,'delivery_zone_not_applicable',409);return None
    require(isinstance(code,str),'delivery_zone_required',409)
    zone=next((x for x in zones if x['code']==code),None)
    require(zone,'delivery_zone_unavailable',409)
    return zone|{'revision':row['revision'],'destination_verified':False}

def record(c,b,o,terms):
    z=terms.get('delivery_zone')
    if z:c.execute('INSERT INTO checkout_zone_agreements VALUES (?,?,?,?)',(b,o,z['code'],z['revision']))

def agreement(c,b,o):
    if not table_exists(c,'checkout_zone_agreements'):return None
    row=c.execute('SELECT a.zone_code,a.zone_revision,z.zones FROM checkout_zone_agreements a JOIN delivery_zone_revisions z ON z.business_id=a.business_id AND z.revision=a.zone_revision WHERE a.business_id=? AND a.order_id=?',(b,o)).fetchone()
    if not row:return None
    z=next((x for x in json.loads(row['zones']) if x['code']==row['zone_code']),None)
    require(z,'checkout_integrity_failure',503)
    return z|{'revision':row['zone_revision'],'destination_verified':False}
