"""MVP public discovery of explicitly opted-in, published personal storefronts."""
import json,re
from urllib.parse import parse_qs
from .db import connect
from .identity import Identity,Fault,write,audit,now
from .identity_security import session
from .http_json import read_json
from .pcom import CLASSIFICATIONS,profile
from .pcom_storefront import published,canonical

ID=r'[a-f0-9]{32}'
PRIVATE=re.compile(r'/api/v1/businesses/('+ID+r')/pcom/discovery')
PUBLIC='/api/v1/public/discovery'
ACTIONS=('pcom.discovery.enable','pcom.discovery.disable')

def consent(c,b):
    r=c.execute("SELECT id,action,created_at FROM identity_audit WHERE business_id=? AND target_id=? AND action IN (?,?) ORDER BY created_at DESC,id DESC LIMIT 1",(b,b,*ACTIONS)).fetchone()
    return {'enabled':bool(r and r['action']==ACTIONS[0]),'revision':r['id'] if r else None}

class Discovery:
    def __init__(self,cfg):self.path=cfg.database
    def merchant(self,token,b,d=None):
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None:c.execute('BEGIN')
            u=session(c,token)['id'];Identity.membership(c,b,u,('owner',) if d is not None else ('owner','manager'))
            if profile(c,b) is None:raise Fault(404,'not_found')
            old=consent(c,b)
            if d is None:return old
            if set(d)!={'enabled','expected_revision'} or type(d['enabled']) is not bool or (d['expected_revision'] is not None and not isinstance(d['expected_revision'],str)):raise Fault(400,'invalid_discovery_consent')
            if d['expected_revision']!=old['revision']:raise Fault(409,'stale_revision')
            if d['enabled']==old['enabled']:return old
            # Audit timestamps are second-resolution; refuse ambiguous ordering instead of
            # inventing timestamps or treating random UUIDs as chronological.
            last=c.execute("SELECT MAX(created_at) FROM identity_audit WHERE business_id=? AND target_id=? AND action IN (?,?)",(b,b,*ACTIONS)).fetchone()[0]
            if last is not None and last>=now():raise Fault(409,'discovery_retry_next_second')
            audit(c,b,u,ACTIONS[0 if d['enabled'] else 1],b)
            return consent(c,b)
    def search(self,q='',country='',activity='',model='',after=''):
        if len(q)>120 or (country and not re.fullmatch('[A-Z]{2}',country)) or (activity and activity not in CLASSIFICATIONS['activity']) or (model and model not in CLASSIFICATIONS['operating_model']) or (after and not re.fullmatch(ID,after)):raise Fault(400,'invalid_discovery_filter')
        q=q.strip().casefold();items=[];cursor=None
        with connect(self.path) as c:
            c.execute('BEGIN')
            # Bounded keyset scan, no private drafts or branch labels returned.
            rows=c.execute("""SELECT s.business_id,b.name,p.country,p.activity,p.operating_model,p.workspace
                FROM pcom_storefronts s JOIN businesses b ON b.id=s.business_id
                JOIN pcom_profiles p ON p.business_id=s.business_id
                JOIN catalogues k ON k.business_id=s.business_id AND k.id=s.catalogue_id
                WHERE p.publication=1 AND k.status='published' AND s.business_id>?
                ORDER BY s.business_id LIMIT 101""",(after,)).fetchall()
            for r in rows[:100]:
                b=r['business_id'];cursor=b
                if not consent(c,b)['enabled']:continue
                if country and r['country']!=country or activity and r['activity']!=activity or model and r['operating_model']!=model:continue
                try:snap=published(c,b)
                except Fault as ex:
                    if ex.status!=404:raise
                    continue
                entries=[{'name':x['name'],'kind':x['kind'],'path':canonical(b)+'/item/'+x['id']} for x in snap['entries']]
                matches=[x for x in entries if q in x['name'].casefold()]
                if q and q not in r['name'].casefold() and q not in snap['name'].casefold() and not matches:continue
                items.append({'name':r['name'],'catalogue':snap['name'],'country':r['country'],'activity':r['activity'],'operating_model':r['operating_model'],'workspace':r['workspace'],'path':canonical(b),'items':(matches if q and matches else entries)[:5]})
            return {'items':items,'next_cursor':cursor if len(rows)>100 else None}

def dispatch(cfg,e,path,method):
    p=PRIVATE.fullmatch(path)
    if not p and path!=PUBLIC:return None
    allowed=('GET','PUT') if p else ('GET',)
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        svc=Discovery(cfg)
        if p:
            a=e.get('HTTP_AUTHORIZATION','');token=a[7:] if a.startswith('Bearer ') else ''
            return '200 OK',svc.merchant(token,p[1],read_json(e) if method=='PUT' else None),[]
        raw=e.get('QUERY_STRING','')
        if len(raw)>1500:raise Fault(400,'invalid_discovery_filter')
        params=parse_qs(raw,keep_blank_values=True,max_num_fields=8)
        if set(params)-{'q','country','activity','model','after'} or any(len(v)!=1 for v in params.values()):raise Fault(400,'invalid_discovery_filter')
        return '200 OK',svc.search(**{k:v[0] for k,v in params.items()}),[]
    except ValueError:return '400 Bad Request',{'error':'invalid_discovery_filter'},[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests',503:'Service Unavailable'}[ex.status],{'error':ex.code},[]
