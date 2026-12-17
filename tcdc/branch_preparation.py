"""Explicit owner delegation for branch preparation; no commercial/finance authority."""
import json,re
from .identity import Identity,Fault,write,now,audit,active_session
from .db import connect
from .http_json import read_json
from .orders import Orders,ID
from .requests import require,ref

class BranchPreparation:
    def __init__(self,cfg):self.cfg=cfg;self.path=cfg.database
    def grants(self,token,b,d=None):
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None:c.execute('BEGIN')
            owner=active_session(c,token)['id'];Identity.membership(c,b,owner,('owner',))
            if d is not None:
                require(set(d)=={'user_id','branch_id','enabled','expected_enabled'} and type(d['enabled']) is bool and type(d['expected_enabled']) is bool,'invalid_staff_grant')
                user=ref(d['user_id']);branch=ref(d['branch_id']);m=Identity.membership(c,b,user,('staff',))
                require(m['branch_id']==branch,'not_found',404)
                old=c.execute('SELECT 1 FROM branch_preparation_grants WHERE business_id=? AND user_id=? AND branch_id=?',(b,user,branch)).fetchone()
                require(bool(old)==d['expected_enabled'],'stale_grant',409)
                if d['enabled'] and not old:
                    require(c.execute('SELECT COUNT(*) FROM branch_preparation_grants WHERE business_id=?',(b,)).fetchone()[0]<100,'staff_grant_limit',409)
                    c.execute('INSERT INTO branch_preparation_grants VALUES (?,?,?,?,?)',(b,user,branch,owner,now()));audit(c,b,owner,'staff.preparation.grant',user)
                elif not d['enabled'] and old:
                    c.execute('DELETE FROM branch_preparation_grants WHERE business_id=? AND user_id=?',(b,user));audit(c,b,owner,'staff.preparation.revoke',user)
            return {'items':[dict(x) for x in c.execute('SELECT user_id,branch_id,granted_at FROM branch_preparation_grants WHERE business_id=? ORDER BY user_id LIMIT 100',(b,))],'capability':'preparation_only'}

    def work(self,token,b,o=None,d=None):
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None:c.execute('BEGIN')
            u=active_session(c,token)['id'];m=Identity.membership(c,b,u,('staff',));branch=m['branch_id']
            require(c.execute('SELECT 1 FROM branch_preparation_grants WHERE business_id=? AND user_id=? AND branch_id=?',(b,u,branch)).fetchone(),'staff_preparation_not_granted',403)
            orders=Orders(self.cfg)
            def view(r):
                lines=[{k:l[k] for k in ('name','quantity','options')}|({'production':l['production']} if l.get('production') else {}) for l in json.loads(r['snapshot'])['lines']]
                return {k:r[k] for k in ('id','branch_id','state','revision','created_at')}|{'estimate':{'lines':lines,'totals':[]},'allowed_transitions':{'accepted':['in_progress'],'in_progress':['ready']}.get(r['state'],[])}
            if o is None:
                return {'items':[view(r) for r in c.execute("SELECT * FROM commerce_orders WHERE business_id=? AND branch_id=? AND state IN ('accepted','in_progress','ready') ORDER BY created_at,id LIMIT 100",(b,branch))],'limit':100,'scope':'branch_preparation'}
            r=orders.get(c,o);require(r['business_id']==b and r['branch_id']==branch and r['state'] in ('accepted','in_progress','ready'),'not_found',404)
            if d is not None:
                require(set(d)=={'state','expected_revision'} and type(d['expected_revision']) is int,'invalid_transition')
                require(r['revision']==d['expected_revision'],'stale_revision',409)
                require(d['state'] in view(r)['allowed_transitions'],'transition_not_allowed',409)
                r=orders.change(c,r,u,d['state'],branch);audit(c,b,u,'staff.preparation.'+d['state'],o)
            return view(r)

GRANTS=re.compile(r'/api/v1/businesses/('+ID+r')/branch-preparation-grants')
WORK=re.compile(r'/api/v1/businesses/('+ID+r')/staff-preparation(?:/('+ID+r')/transition)?')
def dispatch(cfg,e,path,method):
    grant=GRANTS.fullmatch(path);work=WORK.fullmatch(path)
    if not (grant or work):return None
    allowed=('GET','POST') if grant else ('POST',) if work[2] else ('GET',)
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        a=e.get('HTTP_AUTHORIZATION','');t=a[7:] if a.startswith('Bearer ') else None
        data=read_json(e) if method=='POST' else None;svc=BranchPreparation(cfg)
        return '200 OK',svc.grants(t,grant[1],data) if grant else svc.work(t,work[1],work[2],data),[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests',503:'Service Unavailable'}[ex.status],{'error':ex.code},[]
