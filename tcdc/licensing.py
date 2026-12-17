"""Provisional local licence terms. No charge, contract or remote administrator authority."""
import json, re
from .db import connect
from .identity import Identity, Fault, now, write, name_value

# Version 1 is immutable in this prototype. No approved prices or payment obligations.
PLANS={
 'starter':(2,1,10,False,False),
 'growth':(10,5,100,False,True),
 'white_label':(25,10,250,True,True),
 'enterprise':(100,100,500,True,True),
}
TABLES={'catalogues':'catalogues','branches':'branches','qr_destinations':'qr_destinations'}
def plan(pid):
    a,b,q,w,r=PLANS[pid]
    return {'id':pid,'version':1,'limits':{'catalogues':a,'branches':b,'qr_destinations':q},'white_label_eligible':w,'commercial_requests':r,'orders':True,'dedicated_eligible':pid=='enterprise','price':None}
def effective(row,t=None):
    if row is None: return 'unassigned_local'
    if row['status']!='active': return row['status']
    t=now() if t is None else t
    return 'active' if row['starts_at']<=t<row['expires_at'] else 'expired' if t>=row['expires_at'] else 'not_started'
def current(c,b): return c.execute('SELECT * FROM commercial_licences WHERE business_id=?',(b,)).fetchone()
def usage(c,b,key): return c.execute('SELECT COUNT(*) FROM '+TABLES[key]+' WHERE business_id=?',(b,)).fetchone()[0]
def enforcement(c):
    row=c.execute('SELECT strict,revision FROM licence_policy WHERE id=1').fetchone()
    if not row: raise Fault(409,'licence_policy_unavailable')
    return {'strict':bool(row['strict']),'revision':row['revision']}

def permitted(c,b,feature):
    from .platform import commercial_allowed
    if not commercial_allowed(c,b,feature): return False
    from .pcom import allowed
    if feature=="orders" and not allowed(c,b,"orders"): return False
    from .pcom_operations import feature_allowed
    if not feature_allowed(c,b,feature): return False
    policy=enforcement(c); row=current(c,b)
    return (not policy['strict']) if row is None else (effective(row)=='active' and plan(row['plan_id'])[feature])

def gate(c,b,feature=None,quota=None):
    from .platform import commercial_allowed
    if feature and not commercial_allowed(c,b,feature): raise Fault(409,"platform_commerce_paused")
    from .pcom import require_capability
    if feature=="orders": require_capability(c,b,"orders")
    from .pcom_operations import feature_allowed
    if not feature_allowed(c,b,feature): raise Fault(409,'pcom_tier_feature_unavailable')
    policy=enforcement(c); row=current(c,b)
    # Existing local development tenants preserve behavior. Production is blocked by Config.
    if row is None:
        if policy['strict']: raise Fault(409,'licence_required')
        return
    if effective(row)!='active': raise Fault(409,'licence_inactive')
    p=plan(row['plan_id'])
    if feature and not p[feature]: raise Fault(409,'licence_feature_unavailable')
    if quota and usage(c,b,quota)>=p['limits'][quota]: raise Fault(409,'licence_quota_exceeded')

def summary(c,b):
    row=current(c,b); p=plan(row['plan_id']) if row else None
    return {'business_id':b,'effective_status':effective(row),'licence':dict(row) if row else None,'plan':p,'usage':{k:usage(c,b,k) for k in TABLES},'enforcement':enforcement(c),'billing_live':False,'white_label_activated':False,'dedicated_provisioned':False}

class Licensing:
    def __init__(self,path): self.path=path
    def read(self,u,b):
        with connect(self.path) as c:
            c.execute('BEGIN'); Identity.membership(c,b,u,('owner','manager')); return summary(c,b)
    def change(self,b,action,expected_revision,operator,reason,plan_id=None,days=None,deployment_mode=None):
        # Trusted local operator only; never exposed via merchant HTTP.
        operator=name_value(operator); reason=name_value(reason)
        if type(expected_revision) is not int or expected_revision<0 or action not in ('issue','renew','suspend','resume','terminate','change_plan'): raise Fault(400,'invalid_licence_action')
        with write(self.path) as c:
            from .institutional_authority import legacy_operator
            legacy_operator(c,operator)
            if not c.execute('SELECT 1 FROM businesses WHERE id=?',(b,)).fetchone(): raise Fault(404,'not_found')
            row=current(c,b); t=now(); rev=row['revision'] if row else 0
            if rev!=expected_revision: raise Fault(409,'stale_revision')
            if action=='issue':
                if row: raise Fault(409,'licence_already_issued')
                if not isinstance(plan_id,str) or plan_id not in PLANS or type(days) is not int or not 1<=days<=366: raise Fault(400,'invalid_licence_terms')
                mode=deployment_mode or 'shared'
                if mode not in ('shared','dedicated_requested') or mode=='dedicated_requested' and plan_id!='enterprise': raise Fault(400,'invalid_deployment_mode')
                # Explicit assignment cannot start below current recorded usage.
                if any(usage(c,b,k)>v for k,v in plan(plan_id)['limits'].items()): raise Fault(409,'existing_usage_exceeds_plan')
                c.execute('INSERT INTO commercial_licences VALUES (?,?,1,?,?,?,?,?)',(b,plan_id,'active',t,t+days*86400,1,mode))
            else:
                if not row: raise Fault(404,'not_found')
                if row['status']=='terminated': raise Fault(409,'licence_terminated')
                if action=='change_plan':
                    if effective(row,t)!='active': raise Fault(409,'licence_inactive')
                    if not isinstance(plan_id,str) or plan_id not in PLANS or days is not None: raise Fault(400,'invalid_licence_terms')
                    mode=row['deployment_mode'] if deployment_mode is None else deployment_mode
                    if mode not in ('shared','dedicated_requested') or mode=='dedicated_requested' and plan_id!='enterprise': raise Fault(400,'invalid_deployment_mode')
                    if any(usage(c,b,k)>v for k,v in plan(plan_id)['limits'].items()): raise Fault(409,'existing_usage_exceeds_plan')
                    if plan_id==row['plan_id'] and mode==row['deployment_mode']: raise Fault(409,'unchanged_plan')
                    c.execute('UPDATE commercial_licences SET plan_id=?,deployment_mode=?,revision=? WHERE business_id=?',(plan_id,mode,rev+1,b))
                    r=current(c,b); c.execute('INSERT INTO licence_events(business_id,revision,action,operator,reason,snapshot,created_at) VALUES (?,?,?,?,?,?,?)',(b,r['revision'],action,operator,reason,json.dumps(dict(r),sort_keys=True),t)); return summary(c,b)
                if plan_id is not None or deployment_mode is not None or action!='renew' and days is not None: raise Fault(400,'invalid_licence_terms')
                status=row['status']; expiry=row['expires_at']
                if action=='renew':
                    if type(days) is not int or not 1<=days<=366: raise Fault(400,'invalid_licence_terms')
                    expiry=max(expiry,t)+days*86400
                elif action=='suspend' and status=='active': status='suspended'
                elif action=='resume' and status=='suspended' and expiry>t: status='active'
                elif action=='terminate': status='terminated'
                else: raise Fault(409,'transition_not_allowed')
                c.execute('UPDATE commercial_licences SET status=?,expires_at=?,revision=? WHERE business_id=?',(status,expiry,rev+1,b))
            r=current(c,b); c.execute('INSERT INTO licence_events(business_id,revision,action,operator,reason,snapshot,created_at) VALUES (?,?,?,?,?,?,?)',(b,r['revision'],action,operator,reason,json.dumps(dict(r),sort_keys=True),t)); return summary(c,b)

PRIVATE=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/licence')
def dispatch(config,e,path,method):
    match=PRIVATE.fullmatch(path)
    if not match: return None
    if method not in ('GET','HEAD'): return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','GET, HEAD')]
    try:
        a=e.get('HTTP_AUTHORIZATION',''); u=Identity(config.database).authenticate(a[7:] if a.startswith('Bearer ') else None)['id']
        return '200 OK',Licensing(config.database).read(u,match[1]),[]
    except Fault as ex:
        return f'{ex.status} '+{401:'Unauthorized',403:'Forbidden',404:'Not Found'}.get(ex.status,'Bad Request'),{'error':ex.code},[]
