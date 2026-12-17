"""Explicit synthetic institutional MFA routes; workspace authority remains explicit."""
from .identity import Fault
from .http_json import read_json

ROUTES={
 '/api/v1/institutional/mfa/start':('POST',('email','password','authorization')),
 '/api/v1/institutional/mfa/confirm':('POST',('email','password','confirmation','code')),
 '/api/v1/institutional/login':('POST',('email','password','code')),
 '/api/v1/institutional/session':('GET',()),
 '/api/v1/institutional/logout':('POST',()),
}


def dispatch(service,e,path,method):
    if path not in ROUTES:return None
    allowed,fields=ROUTES[path]
    headers=[]  # central WSGI response always sets no-store
    if service is None:return '403 Forbidden',{'error':'institutional_unavailable'},headers
    if method!=allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},headers+[('Allow',allowed)]
    try:
        if fields:
            data=read_json(e)
            if set(data)!=set(fields):raise Fault(400,'invalid_request')
            operation=path.rsplit('/',1)[1]
            result=getattr(service,operation)(*(data[k] for k in fields),e.get('REMOTE_ADDR','local'))
        else:
            auth=e.get('HTTP_AUTHORIZATION','');token=auth[7:] if auth.startswith('Bearer ') else None
            result=service.status(token) if method=='GET' else service.logout(token)
        return '200 OK',result,headers
    except Fault as ex:
        return str(ex.status)+' '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}[ex.status],{'error':ex.code},headers
