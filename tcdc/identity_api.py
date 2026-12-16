"""JSON API only, bearer sessions. Browser credential storage is intentionally absent."""
import json,re
from .identity import Identity,Fault
from .http_json import read_json

PREFIX='/api/v1/'
ROUTES={ 'auth/register':('POST',), 'auth/login':('POST',), 'auth/logout':('POST',), 'me':('GET',), 'businesses':('GET','POST') }
BUSINESS=re.compile(r'businesses/([a-f0-9]{32})/(branches|members)(?:/([a-f0-9]{32}))?')

def dispatch(config,e,path,method):
    route=path.removeprefix(PREFIX); match=BUSINESS.fullmatch(route)
    if not path.startswith(PREFIX) or (route not in ROUTES and not match): return None
    allowed=ROUTES.get(route) if not match else (('DELETE',) if match[3] and match[2]=='members' else ('GET','POST') if not match[3] else ())
    if method not in allowed: return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    service=Identity(config.database)
    try:
        body={}
        if method=='POST': body=read_json(e)
        if route=='auth/register': return '201 Created',service.register(body.get('email'),body.get('password'),e.get('REMOTE_ADDR','local')),[]
        if route=='auth/login': return '200 OK',service.login(body.get('email'),body.get('password'),e.get('REMOTE_ADDR','local')),[]
        auth=e.get('HTTP_AUTHORIZATION',''); token=auth[7:] if auth.startswith('Bearer ') else None
        user=service.authenticate(token); u=user['id']
        if route=='auth/logout': service.logout(token); return '200 OK',{'status':'logged_out'},[]
        if route=='me': return '200 OK',user,[]
        if route=='businesses':
            return ('201 Created',service.create_business(u,body.get('name')),[]) if method=='POST' else ('200 OK',{'items':service.businesses(u)},[])
        b,resource,target=match.groups()
        if resource=='branches':
            return ('201 Created',service.create_branch(u,b,body.get('name'),body.get('timezone')),[]) if method=='POST' else ('200 OK',{'items':service.branches(u,b)},[])
        if method=='DELETE': service.revoke(u,b,target); return '200 OK',{'status':'revoked'},[]
        if method=='POST': return '200 OK',service.grant(u,b,body.get('user_id'),body.get('role'),body.get('branch_id')),[]
        return '200 OK',{'items':service.staff(u,b)},[]
    except Fault as ex:
        phrases={400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}
        return f'{ex.status} {phrases[ex.status]}',{'error':ex.code},[]
