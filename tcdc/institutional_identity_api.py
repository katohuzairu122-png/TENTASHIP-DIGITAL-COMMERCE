"""Only synthetic enrollment confirmation exposed; no institutional login."""
from .identity import Fault
from .http_json import read_json
from .institutional_identity import InstitutionalIdentity


def dispatch(cfg,e,path,method):
    if path!='/api/v1/institutional/enrollment/confirm':return None
    if method!='POST':return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','POST')]
    try:
        service=InstitutionalIdentity(cfg)
        data=read_json(e)
        if set(data)!={'enrollment','password'}:raise Fault(400,'invalid_enrollment')
        return '200 OK',service.confirm(data['enrollment'],data['password'],e.get('REMOTE_ADDR','local')),[]
    except Fault as ex:
        return str(ex.status)+' '+{400:'Bad Request',403:'Forbidden',415:'Unsupported Media Type',429:'Too Many Requests'}[ex.status],{'error':ex.code},[]
