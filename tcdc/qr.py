"""Stable QR links to published snapshots, scoped administration, aggregate counts."""
import datetime, io, json, re, secrets
import qrcode
from qrcode.image.svg import SvgPathImage
from .identity import Identity, Fault, write, audit, now, name_value
from .catalogue import Catalogue
from .db import connect
from .storefront import render
from .catalogue_api import body

KINDS=('business','branch','table','room','location','product','collection')
ID=re.compile(r'[a-f0-9]{32}')
PRIVATE=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/qr(?:/([a-f0-9]{32})(?:/(svg|analytics))?)?')
PUBLIC=re.compile(r'/q/([a-f0-9]{32})')

def valid_id(v): return isinstance(v,str) and ID.fullmatch(v) is not None

def day(): return datetime.datetime.now(datetime.timezone.utc).date().isoformat()

class QR:
    def __init__(self,path): self.path=path
    def get(self,c,b,k):
        r=c.execute('SELECT * FROM qr_destinations WHERE business_id=? AND id=?',(b,k)).fetchone()
        if not r: raise Fault(404,'not_found')
        return dict(r)
    def list(self,u,b):
        with connect(self.path) as c:
            c.execute('BEGIN'); Identity.membership(c,b,u,('owner','manager'))
            return [dict(r) for r in c.execute('SELECT * FROM qr_destinations WHERE business_id=? ORDER BY created_at,id LIMIT 500',(b,))]
    def create(self,u,b,d):
        if set(d)-{'catalogue_id','kind','branch_id','target_id','label'}: raise Fault(400,'invalid_qr')
        k=d.get('catalogue_id'); kind=d.get('kind'); branch=d.get('branch_id'); target=d.get('target_id'); label=name_value(d.get('label'))
        if not valid_id(k) or kind not in KINDS: raise Fault(400,'invalid_qr')
        if kind in ('branch','table','room','location'):
            if not valid_id(branch) or target is not None: raise Fault(400,'invalid_context')
        elif kind in ('product','collection'):
            if not valid_id(target) or branch is not None: raise Fault(400,'invalid_context')
        elif branch is not None or target is not None: raise Fault(400,'invalid_context')
        q=secrets.token_hex(16)
        with write(self.path) as c:
            Identity.membership(c,b,u,('owner','manager')); Catalogue(self.path).editable(c,b,k)
            if branch and not c.execute('SELECT 1 FROM branches WHERE business_id=? AND id=?',(b,branch)).fetchone(): raise Fault(400,'invalid_branch')
            if kind=='product' and not c.execute("SELECT 1 FROM catalogue_entries WHERE business_id=? AND catalogue_id=? AND id=? AND kind='product'",(b,k,target)).fetchone(): raise Fault(400,'invalid_product')
            if kind=='collection': Catalogue(self.path).require_group(c,b,k,target,'collection')
            from .licensing import gate
            gate(c,b,quota="qr_destinations")
            if c.execute('SELECT COUNT(*) FROM qr_destinations WHERE business_id=?',(b,)).fetchone()[0]>=500: raise Fault(409,'local_capacity_limit')
            c.execute('INSERT INTO qr_destinations(id,business_id,catalogue_id,kind,branch_id,label,target_id,created_at) VALUES (?,?,?,?,?,?,?,?)',(q,b,k,kind,branch,label,target,now()))
            audit(c,b,u,'qr.create',q); return self.get(c,b,q)
    def change(self,u,b,q,d):
        if set(d)!={'status','expected_revision'} or d['status'] not in ('active','disabled','retired') or type(d['expected_revision']) is not int: raise Fault(400,'invalid_status')
        with write(self.path) as c:
            Identity.membership(c,b,u,('owner','manager')); r=self.get(c,b,q)
            if r['status']=='retired': raise Fault(409,'qr_retired')
            if r['revision']!=d['expected_revision']: raise Fault(409,'stale_revision')
            if d['status']=='active':
                from .licensing import gate
                gate(c,b)
            c.execute('UPDATE qr_destinations SET status=?, revision=revision+1 WHERE business_id=? AND id=?',(d['status'],b,q)); audit(c,b,u,'qr.status',q)
            return self.get(c,b,q)
    def private(self,u,b,q,analytics=False):
        with connect(self.path) as c:
            c.execute('BEGIN'); Identity.membership(c,b,u,('owner','manager')); r=self.get(c,b,q)
            if analytics:
                items=[dict(x) for x in c.execute('SELECT day,scans FROM qr_daily_scans WHERE business_id=? AND qr_id=? ORDER BY day DESC LIMIT 90',(b,q))]; return {'items':items,'total':sum(x['scans'] for x in items),'window':'latest 90 recorded UTC days'}
            return r
    def resolve(self,q,count=False):
        # Atomic current publication + status check and aggregate increment.
        with (write(self.path) if count else connect(self.path)) as c:
            if not count: c.execute('BEGIN')
            r=c.execute("SELECT q.*,v.snapshot,v.version FROM qr_destinations q JOIN catalogues k ON k.business_id=q.business_id AND k.id=q.catalogue_id JOIN catalogue_versions v ON v.business_id=k.business_id AND v.catalogue_id=k.id AND v.version=k.public_version WHERE q.id=? AND q.status='active' AND k.status='published'",(q,)).fetchone()
            if not r: raise Fault(404,'not_found')
            s={**json.loads(r['snapshot']),'version':r['version']}; kind=r['kind']; target=r['target_id']
            if kind=='product':
                s['entries']=[e for e in s['entries'] if e['id']==target and e['kind']=='product']
                if not s['entries']: raise Fault(404,'not_found')
                s['groups']=[g for g in s['groups'] if g['kind']=='category']; s['collection_entries']=[]
            if kind=='collection':
                if not any(g['id']==target and g['kind']=='collection' for g in s['groups']): raise Fault(404,'not_found')
                links=[x for x in s['collection_entries'] if x['collection_id']==target]; ids={x['entry_id'] for x in links}
                s['entries']=[e for e in s['entries'] if e['id'] in ids]; s['groups']=[g for g in s['groups'] if g['kind']=='category' or g['id']==target]; s['collection_entries']=links
            # Context labels are public merchant-supplied display labels, not credentials.
            if kind in ('branch','table','room','location'):
                branch=c.execute('SELECT name FROM branches WHERE business_id=? AND id=?',(r['business_id'],r['branch_id'])).fetchone()
                if not branch: raise Fault(404,'not_found')
                s['qr_context']=branch['name']+' / '+r['label']
            if count:
                c.execute('INSERT INTO qr_daily_scans VALUES (?,?,?,1) ON CONFLICT(business_id,qr_id,day) DO UPDATE SET scans=qr_daily_scans.scans+1',(r['business_id'],q,day()))
            return s

def svg(url):
    code=qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M,box_size=10,border=4); code.add_data(url); code.make(fit=True)
    out=io.BytesIO(); code.make_image(image_factory=SvgPathImage).save(out); return out.getvalue().decode('utf-8')

def dispatch(config,e,path,method):
    p=PRIVATE.fullmatch(path); public=PUBLIC.fullmatch(path)
    if not p and not public: return None
    if public: allowed=('GET','HEAD')
    elif not p[2]: allowed=('GET','POST')
    elif p[3]: allowed=('GET',)
    else: allowed=('GET','PATCH')
    if method not in allowed: return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    svc=QR(config.database)
    try:
        if public:
            return '200 OK',render(svc.resolve(public[1],method=='GET'),'/commerce/q/'+public[1]),[]
        auth=e.get('HTTP_AUTHORIZATION',''); u=Identity(config.database).authenticate(auth[7:] if auth.startswith('Bearer ') else None)['id']; b,q,action=p.groups()
        if not q:
            return ('201 Created',svc.create(u,b,body(e)),[]) if method=='POST' else ('200 OK',{'items':svc.list(u,b)},[])
        if action=='svg':
            row=svc.private(u,b,q)
            if row['status']=='retired': raise Fault(409,'qr_retired')
            # Do not trust Host or forward headers; local-only configured origin.
            host='[::1]' if config.host=='::1' else config.host
            url=f'http://{host}:{config.port}/q/{q}'
            return '200 OK',svg(url),[('X-TCDC-Content-Type','image/svg+xml; charset=utf-8'),('Content-Disposition',f'attachment; filename="tcdc-qr-{q}.svg"')]
        if action=='analytics': return '200 OK',svc.private(u,b,q,True),[]
        return '200 OK',svc.change(u,b,q,body(e)) if method=='PATCH' else svc.private(u,b,q),[]
    except Fault as ex:
        phrases={400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}
        return f'{ex.status} {phrases[ex.status]}',{'error':ex.code},[]
