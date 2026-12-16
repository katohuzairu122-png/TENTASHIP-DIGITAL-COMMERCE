"""Versioned catalogue routes; public reads use snapshots only."""
import json,re
from .identity import Identity,Fault
from .catalogue import Catalogue,profiles
from .products import Products

PREFIX='/api/v1/'
PRIVATE=re.compile(r'businesses/([a-f0-9]{32})/catalogues(?:/([a-f0-9]{32})(?:/(groups|entries|collection-entries|unlink|publish|unpublish|archive|versions)(?:/([a-f0-9]{32}))?)?)?')
DETAILS=re.compile(r'businesses/([a-f0-9]{32})/catalogues/([a-f0-9]{32})/entries/([a-f0-9]{32})/details')
PUBLIC=re.compile(r'public/catalogues/([a-f0-9]{32})')

from .http_json import read_json

def body(e):
    return read_json(e)

def dispatch(config,e,path,method):
    if not path.startswith(PREFIX): return None
    route=path[len(PREFIX):]; private=PRIVATE.fullmatch(route); public=PUBLIC.fullmatch(route); details=DETAILS.fullmatch(route)
    if not private and not public and not details and route!='catalogue-profiles': return None
    service=Catalogue(config.database)
    allowed=('GET','PUT') if details else ('GET','HEAD') if not private else (('GET','POST') if not private[2] else ('GET','PATCH') if not private[3] else (('PATCH','DELETE') if private[3] in ('groups','entries') else ()) if private[4] else ('GET',) if private[3]=='versions' else ('POST',))
    if method not in allowed: return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        if public: return '200 OK',service.public(public[1]),[]
        if details:
            auth=e.get('HTTP_AUTHORIZATION',''); u=Identity(config.database).authenticate(auth[7:] if auth.startswith('Bearer ') else None)['id']
            b,k,target=details.groups(); product=Products(config.database)
            return '200 OK',product.get(u,b,k,target) if method=='GET' else product.replace(u,b,k,target,body(e)),[]
        if not private: return '200 OK',{'items':profiles()},[]
        auth=e.get('HTTP_AUTHORIZATION',''); u=Identity(config.database).authenticate(auth[7:] if auth.startswith('Bearer ') else None)['id']
        b,k,action,target=private.groups(); data=body(e) if method in ('POST','PATCH') else {}
        status='200 OK'
        if not k:
            result={'items':service.list(u,b)} if method=='GET' else service.create(u,b,data)
            if method=='POST': status='201 Created'
        elif not action: result=service.detail(u,b,k) if method=='GET' else service.update(u,b,k,data)
        elif target: result=service.change_item(u,b,k,action,target,data,method=='DELETE')
        elif action=='unlink': result=service.unlink(u,b,k,data)
        elif action=='versions': result={'items':service.versions(u,b,k)}
        elif action in ('groups','entries','collection-entries'):
            result={'groups':service.group,'entries':service.entry,'collection-entries':service.link}[action](u,b,k,data); status='201 Created' if action!='collection-entries' else '200 OK'
        elif action=='publish': result=service.publish(u,b,k,data)
        else: result=service.withdraw(u,b,k,action=='archive')
        return status,result,[]
    except Fault as ex:
        phrases={400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}
        return f'{ex.status} {phrases[ex.status]}',{'error':ex.code},[]
