"""Branch-scoped private inventory API."""
import re
from .identity import Identity, Fault
from .catalogue_api import body
from .inventory import Inventory
ROUTE=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/branches/([a-f0-9]{32})/inventory(?:/([a-f0-9]{32})(?:/(reconcile|reservations|history|expire)(?:/([a-f0-9]{32})/(release|consume))?)?)?')
PHRASES={400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}
def dispatch(config,e,path,method):
    queued=re.fullmatch(r'/api/v1/businesses/([a-f0-9]{32})/branches/([a-f0-9]{32})/inventory/expiry-jobs',path)
    if queued:
        if method!='POST':return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','POST')]
        try:
            if config.environment not in ('test','staging'):raise Fault(403,'expiry_worker_unavailable')
            from .jobs import Jobs
            a=e.get('HTTP_AUTHORIZATION','');d=body(e)
            if set(d)-{'limit'}:raise Fault(400,'invalid_request')
            result=Jobs(config.database).enqueue_expiry(a[7:] if a.startswith('Bearer ') else None,*queued.groups(),d.get('limit',100))
            return '202 Accepted',result,[]
        except Fault as ex:return f'{ex.status} {PHRASES[ex.status]}',{'error':ex.code},[]
    sweep=re.fullmatch(r'/api/v1/businesses/([a-f0-9]{32})/branches/([a-f0-9]{32})/inventory/sweep',path)
    if sweep:
        if method!='POST': return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','POST')]
        try:
            a=e.get('HTTP_AUTHORIZATION','');u=Identity(config.database).authenticate(a[7:] if a.startswith('Bearer ') else None)['id']; d=body(e)
            if set(d)-{'limit'}: raise Fault(400,'invalid_request')
            return '200 OK',Inventory(config.database).sweep_branch(u,*sweep.groups(),d.get('limit',100)),[]
        except Fault as ex: return f'{ex.status} {PHRASES[ex.status]}',{'error':ex.code},[]
    m=ROUTE.fullmatch(path)
    if not m: return None
    b,branch,i,action,rid,transition=m.groups()
    if rid and action!='reservations': return '404 Not Found',{'error':'not_found'},[]
    allowed=('GET','POST') if not i else ('GET',) if not action or action=='history' else ('POST',)
    if method not in allowed: return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        a=e.get('HTTP_AUTHORIZATION',''); u=Identity(config.database).authenticate(a[7:] if a.startswith('Bearer ') else None)['id']; s=Inventory(config.database); status='200 OK'
        if not i and method=='POST': result=s.create(u,b,branch,body(e)); status='201 Created'
        elif not action: result=s.read(u,b,branch,i)
        elif action=='reconcile': result=s.reconcile(u,b,branch,i,body(e))
        elif action=='history': result=s.history(u,b,branch,i)
        elif action=='expire': result=s.sweep(u,b,branch,i)
        elif rid: result=s.transition(u,b,branch,i,rid,transition)
        else: result=s.reserve(u,b,branch,i,body(e))
        return status,result,[]
    except Fault as ex: return f'{ex.status} {PHRASES[ex.status]}',{'error':ex.code},[]
