"""Local service scheduling over existing booking resources and commercial requests."""
import json,re
from datetime import date,datetime,timezone
from zoneinfo import ZoneInfo,ZoneInfoNotFoundError
from .identity import Identity,Fault,write,now,uid,audit
from .identity_security import session
from .db import connect
from .http_json import read_json
from .pcom import profile,require_capability
from .licensing import gate
from .operations import normalize_windows,integer,revision,need

ID=r'[a-f0-9]{32}'
MODES=('appointment','walk_in','hybrid','mobile')

def rule(c,b,r):
    return c.execute('SELECT * FROM pcom_service_rules WHERE business_id=? AND resource_id=?',(b,r)).fetchone()

def rule_view(r):
    return dict(r)|{'windows':json.loads(r['windows']),'closed_dates':json.loads(r['closed_dates'])} if r else {'configured':False,'revision':0}

def zone(v):
    need(isinstance(v,str) and len(v)<=100 and not v.startswith('/') and '..' not in v,'invalid_timezone')
    try:return ZoneInfo(v)
    except (ZoneInfoNotFoundError,ValueError):raise Fault(400,'invalid_timezone')

def dates(v):
    need(isinstance(v,list) and len(v)<=100,'invalid_closed_dates')
    out=[]
    for x in v:
        need(isinstance(x,str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}',x),'invalid_closed_dates')
        try:out.append(date.fromisoformat(x).isoformat())
        except ValueError:raise Fault(400,'invalid_closed_dates')
    return sorted(set(out))

def interval(r,start,end,walk=False):
    need(r['mode'] in (('walk_in','hybrid') if walk else ('appointment','hybrid','mobile')),'service_mode_restricted',409)
    need(start%60==0 and end-start==r['duration']*60,'service_duration_restricted',409)
    lo=start-r['buffer_before']*60; hi=end+r['buffer_after']*60
    tz=zone(r['timezone']); windows=json.loads(r['windows']); closed=set(json.loads(r['closed_dates']))
    first=datetime.fromtimestamp(lo,tz); offset=first.utcoffset()
    # Iterate occupied minutes in absolute time. Reject offset transitions and ambiguous
    # local times conservatively rather than silently scheduling through DST folds/gaps.
    for t in range(lo,hi,60):
        d=datetime.fromtimestamp(t,tz); minute=d.hour*60+d.minute
        need(d.utcoffset()==offset and d.replace(fold=0).utcoffset()==d.replace(fold=1).utcoffset(),'ambiguous_service_time',409)
        need(d.date().isoformat() not in closed and any(w['day']==d.weekday() and w['start_minute']<=minute<w['end_minute'] for w in windows),'outside_service_window',409)
    return lo,hi

def conflict(c,b,r,lo,hi,units=1):
    # Existing bookings without an allocation retain their original occupied interval.
    booked=c.execute("""SELECT 1 FROM commercial_requests q LEFT JOIN pcom_service_allocations a ON a.business_id=q.business_id AND a.request_id=q.id
      WHERE q.business_id=? AND q.resource_id=? AND q.state IN ('confirmed','completed') AND COALESCE(a.occupied_from,q.starts_at)<? AND COALESCE(a.occupied_until,q.ends_at)>? LIMIT 1""",(b,r,hi,lo)).fetchone()
    # A serving walk-in continues to block the resource if it overruns; completed ones
    # retain their scheduled buffer until it expires.
    walking=c.execute("SELECT 1 FROM pcom_walkins WHERE business_id=? AND resource_id=? AND ((state='serving' AND occupied_from<?) OR (state='completed' AND occupied_from<? AND occupied_until>?)) LIMIT 1",(b,r,hi,hi,lo)).fetchone()
    need(not booked and not walking,'booking_conflict',409)
    from .shared_capacity import guard as shared_guard
    shared_guard(c,b,r,lo,hi,units)

def guard(c,b,r,start,end,units=1):
    x=rule(c,b,r)
    if x:
        lo,hi=interval(x,start,end);conflict(c,b,r,lo,hi,units)
    return x

def allocate(c,b,rid,resource,start,end,units=1):
    x=rule(c,b,resource)
    if x:
        lo,hi=interval(x,start,end);conflict(c,b,resource,lo,hi,units)
        c.execute('INSERT INTO pcom_service_allocations VALUES (?,?,?,?,?,?)',(b,rid,resource,lo,hi,x['revision']))

def public_rule(c,b,r,snapshot):
    x=rule(c,b,r)
    if not x:return None
    entry=next((e for e in snapshot['entries'] if e['id']==x['entry_id'] and e['kind']=='service'),None)
    if not entry:return {'available':False}
    return {'available':x['mode']!='walk_in','revision':x['revision'],'service_id':entry['id'],'service_name':entry['name'],'mode':x['mode'],'timezone':x['timezone'],'windows':json.loads(x['windows']),'closed_dates':json.loads(x['closed_dates']),'min_minutes':x['duration'],'max_minutes':x['duration'],'buffer_before':x['buffer_before'],'buffer_after':x['buffer_after']}

def require_published_service(c,b,r,snapshot,payload=None):
    x=public_rule(c,b,r,snapshot)
    if x is not None:
        need(x['available'],'service_unavailable',409)
        if payload is not None:need(payload.get('service_rule_revision')==x['revision'],'service_rule_changed',409)

class Services:
    def __init__(self,cfg):self.path=cfg.database
    def auth(self,c,token,b,r):
        u=session(c,token)['id'];Identity.membership(c,b,u,('owner','manager'))
        resource=c.execute("SELECT * FROM booking_resources WHERE business_id=? AND id=? AND kind='appointment'",(b,r)).fetchone()
        need(resource and profile(c,b) is not None,'not_found',404);return u,resource
    def configure(self,token,b,r,d=None):
        with write(self.path) as c:
            u,res=self.auth(c,token,b,r);old=rule(c,b,r)
            if d is None:return rule_view(old)
            need(set(d)=={'entry_id','timezone','mode','duration','buffer_before','buffer_after','windows','closed_dates','expected_revision'},'invalid_service_rule')
            rev=revision(d,old);need(isinstance(d['entry_id'],str) and re.fullmatch(ID,d['entry_id']),'invalid_service_entry')
            need(c.execute("SELECT 1 FROM catalogue_entries WHERE business_id=? AND catalogue_id=? AND id=? AND kind='service'",(b,res['catalogue_id'],d['entry_id'])).fetchone(),'not_found',404)
            if old:need(old['entry_id']==d['entry_id'],'service_binding_immutable',409)
            need(d['mode'] in MODES,'invalid_service_mode');zone(d['timezone']);duration=integer(d['duration'],5,480);before=integer(d['buffer_before'],0,120);after=integer(d['buffer_after'],0,120);windows=normalize_windows(d['windows']);closed=dates(d['closed_dates'])
            c.execute('INSERT INTO pcom_service_rules VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(business_id,resource_id) DO UPDATE SET timezone=excluded.timezone,mode=excluded.mode,duration=excluded.duration,buffer_before=excluded.buffer_before,buffer_after=excluded.buffer_after,windows=excluded.windows,closed_dates=excluded.closed_dates,revision=excluded.revision',(b,r,d['entry_id'],d['timezone'],d['mode'],duration,before,after,json.dumps(windows),json.dumps(closed),rev));audit(c,b,u,'pcom.service.configure',r);return rule_view(rule(c,b,r))
    def queue(self,token,b,r,d=None):
        with write(self.path) as c:
            u,res=self.auth(c,token,b,r);x=rule(c,b,r);need(x,'service_rule_required',409)
            if d is not None:
                action=d.get('action');need(isinstance(action,str),'invalid_walkin_action')
                if action=='enqueue':
                    need(set(d)=={'action'},'invalid_walkin_action');require_capability(c,b,'appointments');gate(c,b,feature='commercial_requests');need(x['mode'] in ('walk_in','hybrid'),'service_mode_restricted',409)
                    need(c.execute("SELECT COUNT(*) FROM pcom_walkins WHERE business_id=? AND resource_id=? AND state='waiting'",(b,r)).fetchone()[0]<100,'queue_full',409)
                    ident=uid();c.execute("INSERT INTO pcom_walkins(id,business_id,resource_id,state,created_at) VALUES (?,?,?,'waiting',?)",(ident,b,r,now()));audit(c,b,u,'pcom.walkin.enqueue',ident)
                else:
                    need(set(d)=={'action','id','expected_revision'} and isinstance(d['id'],str),'invalid_walkin_action');q=c.execute('SELECT * FROM pcom_walkins WHERE business_id=? AND resource_id=? AND id=?',(b,r,d['id'])).fetchone();need(q,'not_found',404);revision(d,q)
                    if action=='start' and q['state']=='waiting':
                        require_capability(c,b,'appointments');gate(c,b,feature='commercial_requests');need(c.execute("SELECT id FROM pcom_walkins WHERE business_id=? AND resource_id=? AND state='waiting' ORDER BY seq LIMIT 1",(b,r)).fetchone()[0]==q['id'],'queue_priority',409)
                        start=now()//60*60;end=start+x['duration']*60;lo,hi=interval(x,start,end,True);conflict(c,b,r,lo,hi)
                        c.execute("UPDATE pcom_walkins SET state='serving',revision=revision+1,starts_at=?,ends_at=?,occupied_from=?,occupied_until=? WHERE id=?",(start,end,lo,hi,q['id']))
                    elif action=='complete' and q['state']=='serving':
                        # Keep the original occupied range; if service overruns preserve its trailing buffer.
                        tail=q['occupied_until']-q['ends_at'];c.execute("UPDATE pcom_walkins SET state='completed',revision=revision+1,occupied_until=? WHERE id=?",(max(q['occupied_until'],now()+tail),q['id']))
                    elif action=='cancel' and q['state']=='waiting':c.execute("UPDATE pcom_walkins SET state='cancelled',revision=revision+1 WHERE id=?",(q['id'],))
                    else:raise Fault(409,'walkin_transition_not_allowed')
                    audit(c,b,u,'pcom.walkin.'+action,q['id'])
            return {'items':[dict(q) for q in c.execute("SELECT id,seq,state,revision,created_at,starts_at,ends_at FROM pcom_walkins WHERE business_id=? AND resource_id=? ORDER BY CASE WHEN state IN ('waiting','serving') THEN 0 ELSE 1 END,seq DESC LIMIT 150",(b,r))],'mode':x['mode']}

ROUTE=re.compile(r'/api/v1/businesses/('+ID+r')/pcom/services/('+ID+r')(/walkins)?')
def dispatch(cfg,e,path,method):
    m=ROUTE.fullmatch(path)
    if not m:return None
    methods=('GET','POST') if m[3] else ('GET','PUT')
    if method not in methods:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(methods))]
    try:
        a=e.get('HTTP_AUTHORIZATION','');t=a[7:] if a.startswith('Bearer ') else '';svc=Services(cfg);data=read_json(e) if method!='GET' else None
        return '200 OK',(svc.queue if m[3] else svc.configure)(t,m[1],m[2],data),[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests',503:'Service Unavailable'}[ex.status],{'error':ex.code},[]
