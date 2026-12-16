"""Local identity lifecycle HTTP contract; bearer credentials never appear in URLs."""
import re
from .identity import Fault
from .catalogue_api import body
from .identity_security import IdentitySecurity

ROUTES={'/api/v1/auth/security':'GET','/api/v1/auth/verification/confirm':'POST','/api/v1/auth/recovery/confirm':'POST','/api/v1/auth/sessions/rotate':'POST','/api/v1/auth/sessions/revoke-all':'POST','/api/v1/auth/invitations/accept':'POST','/api/v1/auth/invitations/preview':'POST'}
INVITES=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/invitations(?:/([a-f0-9]{32}))?')
def dispatch(config,e,path,method):
    match=INVITES.fullmatch(path)
    if path not in ROUTES and not match:return None
    allowed=('DELETE',) if match and match[2] else ('GET','POST') if match else (ROUTES[path],)
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    s=IdentitySecurity(config.database); auth=e.get('HTTP_AUTHORIZATION',''); token=auth[7:] if auth.startswith('Bearer ') else None
    try:
        d=body(e) if method=='POST' else {}; ip=e.get('REMOTE_ADDR','local')
        if path.endswith('/verification/confirm'):r=s.confirm(d.get('challenge'),'verify',ip)
        elif path.endswith('/recovery/confirm'):r=s.confirm(d.get('challenge'),'recover',ip,d.get('password'))
        elif path.endswith('/security'):r=s.status(token)
        elif path.endswith('/rotate'):r=s.rotate(token)
        elif path.endswith('/revoke-all'):r=s.revoke_all(token)
        elif path.endswith('/preview'):r=s.preview(token,d.get('invitation'))
        elif path.endswith('/accept'):r=s.accept(token,d.get('invitation'))
        elif method=='GET':r=s.list_invites(token,match[1])
        elif method=='DELETE':r=s.revoke_invite(token,match[1],match[2])
        else:r=s.invite(token,match[1],d.get('email'),d.get('role'),d.get('branch_id'))
        return '200 OK',r,[]
    except Fault as ex:
        phrases={400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}
        return f'{ex.status} {phrases[ex.status]}',{'error':ex.code},[]
