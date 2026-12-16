"""Provisional regional configuration, minimal locale catalogues and policy draft register."""
import json,re,hashlib
from .identity import Identity,Fault,write,now,uid,audit as tenant_audit
from .platform import Platform,audit,revision
from .db import connect
from .http_json import read_json

LABELS={
'en':{'title':'Regional preferences','language':'Language','region':'Region','currency':'Preferred currency','save':'Save preferences','notice':'Preferences only. Existing prices and orders remain unchanged.'},
'ar':{'title':'التفضيلات الإقليمية','language':'اللغة','region':'المنطقة','currency':'العملة المفضلة','save':'حفظ التفضيلات','notice':'هذه تفضيلات فقط. الأسعار والطلبات الحالية لا تتغير.'},
'fr':{'title':'Préférences régionales','language':'Langue','region':'Région','currency':'Devise préférée','save':'Enregistrer les préférences','notice':'Préférences uniquement. Les prix et commandes existants restent inchangés.'}}
LABELS.update({
'es':{'title':'Preferencias regionales','language':'Idioma','region':'Región','currency':'Moneda preferida','save':'Guardar preferencias','notice':'Solo preferencias. Los precios y pedidos existentes no cambian.'},
'sw':{'title':'Mapendeleo ya eneo','language':'Lugha','region':'Eneo','currency':'Sarafu inayopendelewa','save':'Hifadhi mapendeleo','notice':'Ni mapendeleo tu. Bei na oda zilizopo hazibadiliki.'},
'de':{'title':'Regionale Einstellungen','language':'Sprache','region':'Region','currency':'Bevorzugte Währung','save':'Einstellungen speichern','notice':'Nur Einstellungen. Bestehende Preise und Bestellungen bleiben unverändert.'}})
# Explicit small pilot registry, not a complete ISO catalogue or legal jurisdiction list.
CURRENCIES={'KWD':3,'USD':2,'UGX':0,'EUR':2,'GBP':2,'AED':2,'SAR':2,'JPY':0}
REGIONS=('KW','US','UG','GB','AE','SA','FR','JP','DE','ES','KE','TZ')

def registry(locale):
    if not isinstance(locale,str) or locale not in LABELS: raise Fault(400,'unsupported_locale')
    return {'locale':locale,'direction':'rtl' if locale=='ar' else 'ltr','labels':LABELS[locale], 'locales':list(LABELS),'regions':list(REGIONS),'currencies':CURRENCIES,'translation_status':'provisional_unreviewed','transaction_currency_unchanged':True}

def authenticated(c,token):
    if not isinstance(token,str) or not token or len(token)>128:raise Fault(401,'authentication_required')
    row=c.execute('SELECT user_id FROM sessions WHERE token_hash=? AND expires_at>?',(hashlib.sha256(token.encode()).hexdigest(),now())).fetchone()
    if not row:raise Fault(401,'authentication_required')
    return row[0]

class GlobalOps:
    def __init__(self,cfg):self.cfg=cfg;self.path=cfg.database
    def preferences(self,token,b,body=None):
        with write(self.path) if body is not None else connect(self.path) as c:
            if body is None:c.execute('BEGIN')
            u=authenticated(c,token);Identity.membership(c,b,u,('owner','manager'))
            row=c.execute('SELECT locale,region,currency,revision FROM business_regions WHERE business_id=?',(b,)).fetchone()
            if body is None:return dict(row) if row else {'locale':'en','region':None,'currency':None,'revision':0}
            r=revision(body.get('expected_revision')); loc=body.get('locale'); region=body.get('region'); currency=body.get('currency')
            registry(loc)
            if not isinstance(region,str) or region not in REGIONS or not isinstance(currency,str) or currency not in CURRENCIES:raise Fault(400,'unsupported_region_or_currency')
            if r!=(row['revision'] if row else 0):raise Fault(409,'stale_revision')
            c.execute('INSERT INTO business_regions VALUES (?,?,?,?,?,?) ON CONFLICT(business_id) DO UPDATE SET locale=excluded.locale,region=excluded.region,currency=excluded.currency,revision=excluded.revision,updated_at=excluded.updated_at',(b,loc,region,currency,r+1,now()))
            tenant_audit(c,b,u,'region.change',b)
            return {'locale':loc,'region':region,'currency':currency,'revision':r+1}
    def data_inventory(self,token,b):
        with connect(self.path) as c:
            c.execute('BEGIN');u=authenticated(c,token);Identity.membership(c,b,u,('owner',))
            counts={name:c.execute('SELECT COUNT(*) FROM '+table+' WHERE business_id=?',(b,)).fetchone()[0] for name,table in [('memberships','memberships'),('orders','commerce_orders'),('requests','commercial_requests'),('financial_events','order_finance_events'),('catalogues','catalogues')]}
            return {'business_id':b,'record_counts':counts,'scope':'counts_only_not_personal_data_export','retention_policy':'not_approved','deletion_enabled':False}
    def policies(self,token,body=None):
        with write(self.path) if body is not None else connect(self.path) as c:
            if body is None:c.execute('BEGIN')
            actor=Platform(self.cfg).actor(c,token,body is not None,'policies.write' if body is not None else 'policies.read')['id']
            if body is None:return {'items':[dict(r) for r in c.execute('SELECT id,kind,region,version,content,content_sha256,created_at FROM policy_drafts '+('ORDER BY created_at DESC,version DESC,id DESC' if getattr(c,'dialect',None)=='postgresql' else 'ORDER BY created_at DESC,rowid DESC')+' LIMIT 100')],'status':'draft_only','legal_review':False}
            kind=body.get('kind'); region=body.get('region');content=body.get('content')
            if kind not in ('terms','privacy','retention','regulatory') or region not in (*REGIONS,'GLOBAL'):raise Fault(400,'invalid_policy_scope')
            if not isinstance(content,str) or not 1<=len(content.strip())<=4000 or any((ord(x)<32 and x not in '\n\t') or 0xD800<=ord(x)<=0xDFFF for x in content):raise Fault(400,'invalid_policy_content')
            rev=revision(body.get('expected_revision')); current=c.execute('SELECT COALESCE(MAX(version),0) FROM policy_drafts WHERE kind=? AND region=?',(kind,region)).fetchone()[0]
            if rev!=current:raise Fault(409,'stale_revision')
            ident=uid(); h=hashlib.sha256(content.encode()).hexdigest();c.execute('INSERT INTO policy_drafts VALUES (?,?,?,?,?,?,?,?)',(ident,kind,region,rev+1,content,h,actor,now()));audit(c,actor,'policy.draft',ident,'Unapproved policy draft created')
            return {'id':ident,'version':rev+1,'content_sha256':h,'status':'draft_only'}

ROUTE=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/(regional|data-inventory)')
PUBLIC=re.compile(r'/api/v1/global/locales/([a-z]{2})')
def dispatch(cfg,e,path,method):
    m=ROUTE.fullmatch(path); p=PUBLIC.fullmatch(path); policy=path=='/api/v1/platform/policy-drafts'
    if not(m or p or policy):return None
    allowed=('GET',) if p or (m and m[2]=='data-inventory') else ('GET','POST')
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        auth=e.get('HTTP_AUTHORIZATION','');token=auth[7:] if auth.startswith('Bearer ') else None;body=None
        if method=='POST': body=read_json(e,32768,length_error='invalid_json')
        s=GlobalOps(cfg)
        data=registry(p[1]) if p else s.policies(token,body) if policy else s.data_inventory(token,m[1]) if m[2]=='data-inventory' else s.preferences(token,m[1],body)
        return '200 OK',data,[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type'}[ex.status],{'error':ex.code},[]
