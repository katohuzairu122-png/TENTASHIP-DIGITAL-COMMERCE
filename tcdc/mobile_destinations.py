"""Private mobile-service contact custody. Not included in general request projections."""
import re
from .identity import Identity,write,audit,now
from .identity_security import session
from .requests import require
from .pcom_checkout import clean

def validate(x):
    require(isinstance(x,dict) and set(x)=={'destination','phone'},'mobile_destination_required')
    address=clean(x['destination'],240,'invalid_mobile_destination');phone=clean(x['phone'],20,'invalid_customer_phone')
    require(re.fullmatch(r'\+[1-9][0-9]{7,14}',phone),'invalid_customer_phone')
    return address,phone

def store(c,b,r,x):
    c.execute('INSERT INTO mobile_service_destinations VALUES (?,?,?,?,?)',(b,r,*x,now()))

def get(c,b,r):
    return c.execute('SELECT destination,phone FROM mobile_service_destinations WHERE business_id=? AND request_id=?',(b,r)).fetchone()

def confirm(c,r):
    import json
    if json.loads(r['payload']).get('service_mode')=='mobile':
        require(get(c,r['business_id'],r['id']),'mobile_destination_required',409)

def private(cfg,token,b,r):
    # Audited disclosure to current owner/manager only, while operationally needed.
    with write(cfg.database) as c:
        u=session(c,token)['id'];Identity.membership(c,b,u,('owner','manager'))
        row=c.execute("SELECT state FROM commercial_requests WHERE business_id=? AND id=?",(b,r)).fetchone()
        require(row and row['state'] in ('submitted','confirmed'),'not_found',404)
        x=get(c,b,r);require(x,'not_found',404);audit(c,b,u,'service.destination.read',r)
        return dict(x)
