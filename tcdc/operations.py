"""Tenant-scoped industry operations, shared across catalogue profiles. UTC booking windows.
No new order lifecycle or stock mutation; current commercial engines remain authoritative.
"""
import json,re
from datetime import datetime,timezone
from .identity import Identity,Fault,write,audit
from .db import connect
from .catalogue_api import body
from .inventory import variant_map

ID=r'[a-f0-9]{32}'

def need(ok,code='invalid_operation',status=400):
    if not ok: raise Fault(status,code)

def integer(v,lo,hi):
    need(type(v) is int and lo<=v<=hi); return v

def revision(d,row):
    need(type(d.get('expected_revision')) is int); rev=row['revision'] if row else 0
    need(d['expected_revision']==rev,'stale_revision',409); return rev+1

def quantity_guard(c,b,k,lines):
    # Each variant line independently observes the product's minimum and pack multiple.
    for line in lines:
        r=c.execute('SELECT minimum,multiple FROM industry_quantity_rules WHERE business_id=? AND catalogue_id=? AND entry_id=?',(b,k,line['entry_id'])).fetchone()
        if r: need(line['quantity']>=r['minimum'] and line['quantity']%r['multiple']==0,'quantity_rule_violation',409)

def normalize_windows(windows):
    need(isinstance(windows,list) and len(windows)<=56)
    clean=[]
    for w in windows:
        need(isinstance(w,dict) and set(w)=={'day','start_minute','end_minute'})
        day=integer(w['day'],0,6); start=integer(w['start_minute'],0,1439); end=integer(w['end_minute'],start+1,1440)
        clean.append({'day':day,'start_minute':start,'end_minute':end})
    clean.sort(key=lambda x:(x['day'],x['start_minute']))
    for a,b in zip(clean,clean[1:]): need(a['day']!=b['day'] or a['end_minute']<=b['start_minute'],'overlapping_windows')
    return clean

def generic_schedule(raw):
    # Preserve inherited UTC array and version-1 closure documents.
    from .pcom_services import dates,zone
    try:d=json.loads(raw)
    except (ValueError,TypeError):raise Fault(409,'booking_rule_invalid')
    if isinstance(d,list):return normalize_windows(d),[],'UTC'
    need(isinstance(d,dict),'booking_rule_invalid',409)
    v=d.get('version')
    need((v==1 and set(d)=={'version','windows','closed_dates'}) or
         (v==2 and set(d)=={'version','windows','closed_dates','timezone'}),'booking_rule_invalid',409)
    tz=d.get('timezone','UTC');zone(tz)
    return normalize_windows(d['windows']),dates(d['closed_dates']),tz

def booking_guard(c,b,resource,start,end,units=1):
    from .pcom_services import guard,zone
    if guard(c,b,resource,start,end,units):return
    from .shared_capacity import guard as shared_guard
    shared_guard(c,b,resource,start,end,units)
    r=c.execute('SELECT * FROM industry_booking_rules WHERE business_id=? AND resource_id=?',(b,resource)).fetchone()
    if not r:return
    need(r['min_minutes']*60<=end-start<=r['max_minutes']*60,'booking_duration_restricted',409)
    windows,closed,tzname=generic_schedule(r['windows'])
    if tzname=='UTC':
        # Preserve existing second-granularity UTC behavior.
        cursor=start
        while cursor<end:
            d=datetime.fromtimestamp(cursor,timezone.utc);midnight=int(d.replace(hour=0,minute=0,second=0,microsecond=0).timestamp());day=d.weekday()
            need(d.date().isoformat() not in closed,'booking_closed_date',409)
            matches=[midnight+w['end_minute']*60 for w in windows if w['day']==day and midnight+w['start_minute']*60<=cursor<midnight+w['end_minute']*60]
            need(bool(matches),'outside_booking_window',409);cursor=min(end,max(matches))
        return
    # Same conservative DST policy as PCOM: reject ambiguous local minutes
    # and any offset transition inside an occupied interval.
    need(start%60==0 and end%60==0,'booking_minute_alignment_required',409)
    need(0<end-start<=7*86400,'booking_duration_restricted',409)
    tz=zone(tzname);offset=datetime.fromtimestamp(start,tz).utcoffset()
    for t in range(start,end,60):
        d=datetime.fromtimestamp(t,tz);minute=d.hour*60+d.minute
        need(d.utcoffset()==offset and d.replace(fold=0).utcoffset()==d.replace(fold=1).utcoffset(),'ambiguous_service_time',409)
        need(d.date().isoformat() not in closed,'booking_closed_date',409)
        need(any(w['day']==d.weekday() and w['start_minute']<=minute<w['end_minute'] for w in windows),'outside_booking_window',409)

class Operations:
    def __init__(self,path): self.path=path
    def auth(self,c,u,b): Identity.membership(c,b,u,('owner','manager'))
    def quantity(self,u,b,k,entry,d=None):
        with write(self.path) as c:
            self.auth(c,u,b); need(c.execute('SELECT 1 FROM catalogue_entries WHERE business_id=? AND catalogue_id=? AND id=?',(b,k,entry)).fetchone(),'not_found',404)
            r=c.execute('SELECT * FROM industry_quantity_rules WHERE business_id=? AND catalogue_id=? AND entry_id=?',(b,k,entry)).fetchone()
            if d is not None:
                need(set(d)=={'minimum','multiple','expected_revision'}); rev=revision(d,r); m=integer(d['minimum'],1,1000000); p=integer(d['multiple'],1,1000000)
                need(((m+p-1)//p)*p<=1000000,'unreachable_quantity')
                c.execute('INSERT INTO industry_quantity_rules VALUES (?,?,?,?,?,?) ON CONFLICT(business_id,catalogue_id,entry_id) DO UPDATE SET minimum=excluded.minimum,multiple=excluded.multiple,revision=excluded.revision',(b,k,entry,m,p,rev)); audit(c,b,u,'industry.quantity_rule',entry)
                r=c.execute('SELECT * FROM industry_quantity_rules WHERE business_id=? AND catalogue_id=? AND entry_id=?',(b,k,entry)).fetchone()
            return {'minimum':r['minimum'] if r else 1,'multiple':r['multiple'] if r else 1,'revision':r['revision'] if r else 0,'direct_order_maximum':100,'quotation_maximum':1000000}
    def booking(self,u,b,resource,d=None):
        with write(self.path) as c:
            self.auth(c,u,b); need(c.execute('SELECT 1 FROM booking_resources WHERE business_id=? AND id=?',(b,resource)).fetchone(),'not_found',404)
            r=c.execute('SELECT * FROM industry_booking_rules WHERE business_id=? AND resource_id=?',(b,resource)).fetchone()
            if d is not None:
                from .pcom_services import rule as service_rule
                need(not service_rule(c,b,resource),'personal_service_rule_authoritative',409)
                need({'expected_revision','windows','min_minutes','max_minutes'}<=set(d)<= {'expected_revision','windows','min_minutes','max_minutes','closed_dates','timezone'}); rev=revision(d,r); lo=integer(d['min_minutes'],1,10080); hi=integer(d['max_minutes'],lo,10080); windows=normalize_windows(d['windows'])
                from .pcom_services import dates,zone
                tz=d.get('timezone',generic_schedule(r['windows'])[2] if r else 'UTC');zone(tz)
                closed=dates(d['closed_dates']) if 'closed_dates' in d else generic_schedule(r['windows'])[1] if r else []
                stored=({'version':2,'windows':windows,'closed_dates':closed,'timezone':tz} if tz!='UTC' else {'version':1,'windows':windows,'closed_dates':closed} if closed else windows)
                c.execute('INSERT INTO industry_booking_rules VALUES (?,?,?,?,?,?) ON CONFLICT(business_id,resource_id) DO UPDATE SET revision=excluded.revision,windows=excluded.windows,min_minutes=excluded.min_minutes,max_minutes=excluded.max_minutes',(b,resource,rev,json.dumps(stored),lo,hi)); audit(c,b,u,'industry.booking_rule',resource)
                r=c.execute('SELECT * FROM industry_booking_rules WHERE business_id=? AND resource_id=?',(b,resource)).fetchone()
            return {'configured':bool(r),'revision':r['revision'] if r else 0,'windows':generic_schedule(r['windows'])[0] if r else [],'closed_dates':generic_schedule(r['windows'])[1] if r else [],'min_minutes':r['min_minutes'] if r else 1,'max_minutes':r['max_minutes'] if r else 10080,'timezone':generic_schedule(r['windows'])[2] if r else 'UTC'}
    def barcode(self,u,b,code,d=None):
        need(isinstance(code,str) and re.fullmatch(r'[0-9]{8,14}',code),'invalid_barcode')
        with write(self.path) as c:
            self.auth(c,u,b); r=c.execute('SELECT * FROM industry_barcodes WHERE business_id=? AND code=?',(b,code)).fetchone()
            if d is not None:
                need(set(d)=={'expected_revision','catalogue_id','entry_id','variant_sku'}); rev=revision(d,r); k,e,sku=d['catalogue_id'],d['entry_id'],d['variant_sku']; need(isinstance(k,str) and re.fullmatch(ID,k) and isinstance(e,str) and re.fullmatch(ID,e) and (sku is None or isinstance(sku,str) and len(sku)<=120))
                entry=c.execute('SELECT e.kind,p.details FROM catalogue_entries e LEFT JOIN product_details p ON p.business_id=e.business_id AND p.catalogue_id=e.catalogue_id AND p.entry_id=e.id WHERE e.business_id=? AND e.catalogue_id=? AND e.id=?',(b,k,e)).fetchone(); need(entry and entry['kind']=='product','not_found',404)
                key=(sku or '').casefold(); mapping=variant_map(json.loads(entry['details']) if entry['details'] else None); need(key in mapping,'invalid_variant')
                c.execute('INSERT INTO industry_barcodes VALUES (?,?,?,?,?,?,?) ON CONFLICT(business_id,code) DO UPDATE SET catalogue_id=excluded.catalogue_id,entry_id=excluded.entry_id,variant_key=excluded.variant_key,variant_options=excluded.variant_options,revision=excluded.revision',(b,code,k,e,key,mapping[key],rev)); audit(c,b,u,'industry.barcode',e)
                r=c.execute('SELECT * FROM industry_barcodes WHERE business_id=? AND code=?',(b,code)).fetchone()
            need(r,'not_found',404)
            entry=c.execute('SELECT e.name,p.details FROM catalogue_entries e LEFT JOIN product_details p ON p.business_id=e.business_id AND p.catalogue_id=e.catalogue_id AND p.entry_id=e.id WHERE e.business_id=? AND e.catalogue_id=? AND e.id=?',(b,r['catalogue_id'],r['entry_id'])).fetchone(); mapping=variant_map(json.loads(entry['details']) if entry and entry['details'] else None); need(entry and mapping.get(r['variant_key'])==r['variant_options'],'barcode_variant_changed',409)
            return {'code':code,'catalogue_id':r['catalogue_id'],'entry_id':r['entry_id'],'name':entry['name'],'variant_key':r['variant_key'],'options':json.loads(r['variant_options']),'revision':r['revision']}
    def calendar(self,u,b,resource,start,end):
        # Private read-only snapshot; not a promise of future availability.
        need(type(start) is int and type(end) is int and 0<=start<end<=4102444800 and end-start<=31*86400,'invalid_calendar_range')
        with connect(self.path) as c:
            c.execute('BEGIN');self.auth(c,u,b)
            res=c.execute('SELECT id,branch_id,kind FROM booking_resources WHERE business_id=? AND id=?',(b,resource)).fetchone()
            need(res,'not_found',404)
            from .pcom_services import rule,rule_view
            service=rule(c,b,resource)
            old=c.execute('SELECT * FROM industry_booking_rules WHERE business_id=? AND resource_id=?',(b,resource)).fetchone()
            schedule=rule_view(service) if service else {'configured':bool(old),'timezone':generic_schedule(old['windows'])[2] if old else 'UTC','windows':generic_schedule(old['windows'])[0] if old else [],'min_minutes':old['min_minutes'] if old else None,'max_minutes':old['max_minutes'] if old else None,'closed_dates':generic_schedule(old['windows'])[1] if old else [],'revision':old['revision'] if old else 0}
            rows=c.execute("""SELECT q.id,q.state,q.revision,q.starts_at,q.ends_at,
                COALESCE(a.occupied_from,q.starts_at) AS occupied_from,COALESCE(a.occupied_until,q.ends_at) AS occupied_until
                FROM commercial_requests q LEFT JOIN pcom_service_allocations a ON a.business_id=q.business_id AND a.request_id=q.id
                WHERE q.business_id=? AND q.resource_id=? AND COALESCE(a.occupied_from,q.starts_at)<? AND COALESCE(a.occupied_until,q.ends_at)>?
                ORDER BY occupied_from,q.id LIMIT 101""",(b,resource,end,start)).fetchall()
            walk=c.execute("""SELECT id,state,revision,starts_at,ends_at,occupied_from,occupied_until
                FROM pcom_walkins WHERE business_id=? AND resource_id=? AND occupied_from<? AND
                (state='serving' OR occupied_until>?) AND state IN ('serving','completed')
                ORDER BY occupied_from,id LIMIT 101""",(b,resource,end,start)).fetchall()
            items=[dict(x)|{'type':'booking','blocks_capacity':x['state'] in ('confirmed','completed')} for x in rows]
            items.extend(dict(x)|{'type':'walk_in','blocks_capacity':True,'overrun_possible':x['state']=='serving'} for x in walk)
            items.sort(key=lambda x:(x['occupied_from'],x['id']))
            from .shared_capacity import group_for,occupancy,peak
            group=group_for(c,b,resource)
            shared={'id':group['id'],'label':group['label'],'capacity':group['capacity'],'capacity_revision':group['revision'],'resource_weight':group['weights'][resource],'historical_peak_uses_effective_weights':True,'peak_occupied':peak(occupancy(c,b,group['id'],start,end),start,end)} if group else None
            return {'shared_capacity':shared,'resource':dict(res),'starts_at':start,'ends_at':end,'schedule':schedule,'items':items[:100],
                    'truncated':len(items)>100,'availability_guaranteed':False,'authoritative_state':'commercial_requests_and_walkins'}
    def queue(self,u,b,branch):
        with connect(self.path) as c:
            c.execute('BEGIN'); self.auth(c,u,b); need(c.execute('SELECT 1 FROM branches WHERE business_id=? AND id=?',(b,branch)).fetchone(),'not_found',404)
            items=[]
            for r in c.execute("SELECT o.id,o.catalogue_id,o.context_label,o.state,o.revision,o.created_at,o.snapshot FROM commerce_orders o JOIN catalogues k ON k.business_id=o.business_id AND k.id=o.catalogue_id WHERE o.business_id=? AND o.branch_id=? AND k.industry IN ('restaurant','hospitality') AND o.state IN ('accepted','in_progress','ready') ORDER BY o.created_at,o.id LIMIT 101",(b,branch)):
                items.append({k:r[k] for k in ('id','catalogue_id','context_label','state','revision','created_at')}|{'lines':[{k:l[k] for k in ('name','quantity','options')} for l in json.loads(r['snapshot'])['lines']]})
            return {'items':items[:100],'truncated':len(items)>100,'branch_id':branch,'authoritative_state':'commerce_orders'}

ROUTES=(re.compile(r'/api/v1/businesses/('+ID+r')/catalogues/('+ID+r')/entries/('+ID+r')/quantity-rule'),re.compile(r'/api/v1/businesses/('+ID+r')/booking-resources/('+ID+r')/booking-rule'),re.compile(r'/api/v1/businesses/('+ID+r')/barcodes/([0-9]{8,14})'),re.compile(r'/api/v1/businesses/('+ID+r')/branches/('+ID+r')/preparation-queue'))
def dispatch(cfg,e,path,method):
    edit=re.fullmatch(r'/api/v1/businesses/('+ID+r')/capacity-groups/('+ID+r')',path)
    if edit:
        if method!='PUT':return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','PUT')]
        try:
            from .shared_capacity import Capacity
            auth=e.get('HTTP_AUTHORIZATION','');u=Identity(cfg.database).authenticate(auth[7:] if auth.startswith('Bearer ') else None)['id']
            return '200 OK',Capacity(cfg.database).revise(u,*edit.groups(),body(e)),[]
        except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}[ex.status],{'error':ex.code},[]
    cap=re.fullmatch(r'/api/v1/businesses/('+ID+r')/capacity-groups',path)
    if cap:
        if method not in ('GET','POST'):return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','GET, POST')]
        try:
            from .shared_capacity import Capacity
            auth=e.get('HTTP_AUTHORIZATION','');u=Identity(cfg.database).authenticate(auth[7:] if auth.startswith('Bearer ') else None)['id']
            return ('201 Created' if method=='POST' else '200 OK'),Capacity(cfg.database).groups(u,cap[1],body(e) if method=='POST' else None),[]
        except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}[ex.status],{'error':ex.code},[]
    cal=re.fullmatch(r'/api/v1/businesses/('+ID+r')/booking-resources/('+ID+r')/calendar',path)
    if cal:
        if method!='POST':return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','POST')]
        try:
            auth=e.get('HTTP_AUTHORIZATION','');u=Identity(cfg.database).authenticate(auth[7:] if auth.startswith('Bearer ') else None)['id'];d=body(e)
            need(set(d)=={'starts_at','ends_at'},'invalid_calendar_range')
            return '200 OK',Operations(cfg.database).calendar(u,*cal.groups(),d['starts_at'],d['ends_at']),[]
        except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}[ex.status],{'error':ex.code},[]
    for i,p in enumerate(ROUTES):
        m=p.fullmatch(path)
        if not m:continue
        allowed=('GET',) if i==3 else ('GET','PUT')
        if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
        try:
            auth=e.get('HTTP_AUTHORIZATION',''); u=Identity(cfg.database).authenticate(auth[7:] if auth.startswith('Bearer ') else None)['id']; svc=Operations(cfg.database); fn=(svc.quantity,svc.booking,svc.barcode,svc.queue)[i]; args=m.groups(); result=fn(u,*args,body(e)) if method=='PUT' else fn(u,*args)
            return '200 OK',result,[]
        except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}[ex.status],{'error':ex.code},[]
    return None
