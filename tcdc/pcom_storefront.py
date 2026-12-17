"""Stable local PCOM links; public content is exclusively the current published snapshot."""
import json,re,html as html_lib
from .db import connect
from .identity import Identity,Fault,write,audit,now
from .identity_security import session
from .http_json import read_json
from .pcom import profile,allowed
from .catalogue import Catalogue
from .storefront import render
from .qr import svg

ID=r'[a-f0-9]{32}'
ALIAS=r'[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]'
RESERVED={'admin','api','assets','merchant','platform','shop','store','www','support','login','register','tentaship','infinicus'}

def alias_value(value):
    if not isinstance(value,str) or not re.fullmatch(ALIAS,value) or '--' in value or value in RESERVED or re.fullmatch(ID,value):
        raise Fault(400,'invalid_storefront_alias')
    return value

def canonical(b):return '/shop/'+b

def published(c,b):
    r=c.execute("SELECT s.catalogue_id,v.snapshot,v.version FROM pcom_storefronts s JOIN catalogues k ON k.business_id=s.business_id AND k.id=s.catalogue_id JOIN catalogue_versions v ON v.business_id=k.business_id AND v.catalogue_id=k.id AND v.version=k.public_version WHERE s.business_id=? AND k.status='published'",(b,)).fetchone()
    if not r or not allowed(c,b,'publication'):raise Fault(404,'not_found')
    return {**json.loads(r['snapshot']),'version':r['version']}

class PersonalStorefront:
    def __init__(self,cfg):self.cfg=cfg;self.path=cfg.database
    def merchant(self,token,b,data=None):
        with write(self.path) if data is not None else connect(self.path) as c:
            if data is None:c.execute('BEGIN')
            u=session(c,token)['id'];Identity.membership(c,b,u,('owner',) if data is not None else ('owner','manager'))
            if profile(c,b) is None:raise Fault(404,'not_found')
            r=c.execute('SELECT * FROM pcom_storefronts WHERE business_id=?',(b,)).fetchone()
            if data is not None:
                if set(data)!={'catalogue_id','alias','expected_revision'} or type(data['expected_revision']) is not int:raise Fault(400,'invalid_storefront_configuration')
                k=data['catalogue_id'];a=alias_value(data['alias'])
                if not isinstance(k,str) or not re.fullmatch(ID,k):raise Fault(400,'invalid_catalogue')
                if data['expected_revision']!=(r['revision'] if r else 0):raise Fault(409,'stale_revision')
                cat=Catalogue(self.path).get(c,b,k)
                if cat['status']=='archived':raise Fault(409,'catalogue_archived')
                from .licensing import gate
                gate(c,b)
                if r and r['catalogue_id']!=k:raise Fault(409,'storefront_catalogue_immutable')
                claimed=c.execute('SELECT business_id FROM pcom_storefront_aliases WHERE alias=?',(a,)).fetchone()
                if claimed and claimed[0]!=b:raise Fault(409,'alias_unavailable')
                if r is None:
                    c.execute('INSERT INTO pcom_storefronts VALUES (?,?,1,?,?)',(b,k,a,now()))
                elif a!=r['current_alias']:
                    if not claimed and c.execute('SELECT COUNT(*) FROM pcom_storefront_aliases WHERE business_id=?',(b,)).fetchone()[0]>=20:raise Fault(409,'alias_limit')
                    c.execute('UPDATE pcom_storefronts SET current_alias=?,revision=revision+1 WHERE business_id=?',(a,b))
                if not claimed:c.execute('INSERT INTO pcom_storefront_aliases VALUES (?,?,?)',(a,b,now()))
                audit(c,b,u,'pcom.storefront.configure',b)
                r=c.execute('SELECT * FROM pcom_storefronts WHERE business_id=?',(b,)).fetchone()
            if not r:return {'configured':False,'revision':0,'public':False}
            try:snap=published(c,b)
            except Fault:snap=None
            return {'configured':True,'revision':r['revision'],'catalogue_id':r['catalogue_id'],'alias':r['current_alias'],'path':canonical(b),'alias_path':'/s/'+r['current_alias'],'public':snap is not None,'items':[{'id':x['id'],'name':x['name'],'path':canonical(b)+'/item/'+x['id']} for x in snap['entries']] if snap else []}
    def resolve(self,b=None,alias=None,item=None):
        with connect(self.path) as c:
            c.execute('BEGIN')
            if alias is not None:
                r=c.execute('SELECT business_id FROM pcom_storefront_aliases WHERE alias=?',(alias,)).fetchone()
                if not r:raise Fault(404,'not_found')
                b=r[0]
            snap=published(c,b)
            if item is not None:
                entry=next((x for x in snap['entries'] if x['id']==item),None)
                if entry is None:raise Fault(404,'not_found')
                snap={**snap,'name':entry['name'],'entries':[entry],'collection_entries':[]}
            return b,snap

PRIVATE=re.compile(r'/api/v1/businesses/('+ID+r')/pcom/storefront(/qr)?')
PUBLIC=re.compile(r'/shop/('+ID+r')(?:/item/('+ID+r'))?')
ALIAS_ROUTE=re.compile(r'/s/('+ALIAS+r')')

def dispatch(cfg,e,path,method):
    p=PRIVATE.fullmatch(path);v=PUBLIC.fullmatch(path);a=ALIAS_ROUTE.fullmatch(path)
    if not (p or v or a):return None
    methods=('GET','PUT') if p and not p[2] else ('GET','HEAD')
    if method not in methods:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(methods))]
    svc=PersonalStorefront(cfg)
    try:
        if p:
            auth=e.get('HTTP_AUTHORIZATION','');token=auth[7:] if auth.startswith('Bearer ') else ''
            d=svc.merchant(token,p[1],read_json(e) if method=='PUT' else None)
            if p[2]:
                if not d['public']:raise Fault(404,'not_found')
                host='[::1]' if cfg.host=='::1' else cfg.host
                return '200 OK',svg(f'http://{host}:{cfg.port}'+d['path']),[('X-TCDC-Content-Type','image/svg+xml; charset=utf-8'),('Content-Disposition','attachment; filename="tentaship-storefront.svg"')]
            return '200 OK',d,[]
        b,snap=svc.resolve(alias=a[1]) if a else svc.resolve(b=v[1],item=v[2])
        if a:return '302 Found',{'location':canonical(b)},[('Location',canonical(b))]
        html=render(snap,'/commerce/store/'+snap['id'],item_base=canonical(b)+'/item/',store_home=canonical(b))
        from .pcom_checkout import settings
        from .orders import enabled
        with connect(cfg.database) as c:
            c.execute('BEGIN');opts=settings(c,b)
            from .pcom_services import public_rule
            from .licensing import permitted
            if allowed(c,b,'appointments') and permitted(c,b,'commercial_requests'):
                offers=[];booking=False
                enabled_requests=c.execute("SELECT 1 FROM request_modes WHERE business_id=? AND catalogue_id=? AND kind='appointment' AND enabled=1",(b,snap['id'])).fetchone()
                for resource in c.execute("SELECT id FROM booking_resources WHERE business_id=? AND catalogue_id=? AND kind='appointment' ORDER BY id LIMIT 100",(b,snap['id'])):
                    service=public_rule(c,b,resource['id'],snap)
                    if not service or not service.get('service_name'):continue
                    if service['mode'] not in ('walk_in','hybrid') and not enabled_requests:continue
                    label={'appointment':'Appointment only','walk_in':'Walk-ins only','hybrid':'Appointments and walk-ins','mobile':'Mobile appointments'}[service['mode']]
                    offers.append('<li>'+html_lib.escape(service['service_name'])+' — '+label+' · '+str(service['min_minutes'])+' minutes · '+html_lib.escape(service['timezone'])+'</li>')
                    booking=booking or bool(enabled_requests and service['available'])
                if offers:
                    link='<p><a class="primary" href="/requests/store/'+snap['id']+'">Request a service appointment</a></p>' if booking else ''
                    html=html.replace('</main>','<section class="panel" aria-label="Service options"><h2>Service options</h2><ul>'+''.join(offers)+'</ul>'+link+'<p>Confirm time and handover details privately with the merchant. No payment taken.</p></section></main>')
            if permitted(c,b,'commercial_requests'):
                modes={x[0] for x in c.execute('SELECT kind FROM request_modes WHERE business_id=? AND catalogue_id=? AND enabled=1',(b,snap['id']))}
                links=[]
                if 'quote' in modes and allowed(c,b,'requests'):links.append('Request a quotation')
                if 'product' in modes and allowed(c,b,'requests'):links.append('Reserve a product')
                if 'appointment' in modes and allowed(c,b,'appointments'):links.append('Book a service')
                if modes.intersection({'table','room'}) and allowed(c,b,'requests'):links.append('Request a booking')
                if links:html=html.replace('</main>','<section class="panel"><h2>Customer requests</h2><p>'+ ' · '.join('<a href="/requests/store/'+snap['id']+'">'+label+'</a>' for label in links)+'</p><p>Merchant confirmation required. No payment taken.</p></section></main>')
            if enabled(c,b,snap['id']) and (opts['collection'] or opts['delivery']):
                html=html.replace('<p class="note">Ordering and online payments are not enabled. Ask the business about availability and purchases.</p>','<p><a class="primary" href="'+canonical(b)+'/checkout">Guest checkout</a></p><p class="note">Local cash order requests only. Merchant acceptance required. Online payments disabled.</p>')
        html=html.replace('</main>','<section class="panel" aria-label="Customer navigation"><h2>Explore more</h2><p><a href="/discover">Find other businesses</a> · <a href="/track-order">Track an order</a> · <a href="/track-request">Track a request</a></p></section></main>')
        return '200 OK',html,[]
    except Fault as ex:
        return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}[ex.status],{'error':ex.code},[]
