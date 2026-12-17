"""Shared, unit-count capacity over existing booking and walk-in occupancy.

All allocation decisions must execute under the existing serialized write
boundary. Individual resource exclusivity is unchanged. Half-open intervals.
"""
import json
from .identity import Identity,Fault,write,now,uid,audit
from .db import connect
from .requests import ref,string,number,require

def config(c,b,g):
    row=c.execute('SELECT revision,capacity,weights,effective_at FROM booking_capacity_revisions WHERE business_id=? AND group_id=? ORDER BY revision DESC LIMIT 1',(b,g['id'])).fetchone()
    ids=[x[0] for x in c.execute('SELECT resource_id FROM booking_capacity_members WHERE business_id=? AND group_id=? ORDER BY resource_id',(b,g['id']))]
    return dict(g)|{'resource_ids':sorted(json.loads(row['weights'])) if row else ids,'capacity':row['capacity'] if row else g['capacity'],'revision':row['revision'] if row else 0,'weights':json.loads(row['weights']) if row else {r:1 for r in ids},'effective_at':row['effective_at'] if row else g['created_at']}

def group_for(c,b,r):
    groups=[config(c,b,g) for g in c.execute('SELECT * FROM booking_capacity_groups WHERE business_id=? ORDER BY id LIMIT 101',(b,))]
    matches=[g for g in groups if r in g['resource_ids']]
    require(len(matches)<=1,'capacity_membership_integrity',409)
    return matches[0] if matches else None

def occupancy(c,b,g,lo,hi):
    base={x[0]:1 for x in c.execute('SELECT resource_id FROM booking_capacity_members WHERE business_id=? AND group_id=?',(b,g))}
    revisions=[(x['effective_at'],json.loads(x['weights'])) for x in c.execute('SELECT effective_at,weights FROM booking_capacity_revisions WHERE business_id=? AND group_id=? ORDER BY revision DESC',(b,g))]
    created=c.execute('SELECT created_at FROM booking_capacity_groups WHERE business_id=? AND id=?',(b,g)).fetchone()[0]
    ids=sorted(set(base).union(*(set(weights) for _,weights in revisions)))
    require(len(ids)<=100,'capacity_history_limit',409)
    if not ids:return []
    marks=','.join('?' for _ in ids)
    bookings=c.execute("""SELECT COALESCE(a.occupied_from,q.starts_at),COALESCE(a.occupied_until,q.ends_at),q.resource_id,q.payload
        FROM commercial_requests q LEFT JOIN pcom_service_allocations a ON a.business_id=q.business_id AND a.request_id=q.id
        WHERE q.business_id=? AND q.resource_id IN ("""+marks+""") AND q.state IN ('confirmed','completed')
        AND COALESCE(a.occupied_from,q.starts_at)<? AND COALESCE(a.occupied_until,q.ends_at)>? LIMIT 5001""",(b,*ids,hi,lo)).fetchall()
    walks=c.execute("""SELECT occupied_from,occupied_until,state,resource_id FROM pcom_walkins
        WHERE business_id=? AND resource_id IN ("""+marks+""") AND occupied_from<?
        AND (state='serving' OR (state='completed' AND occupied_until>?)) LIMIT 5001""",(b,*ids,hi,lo)).fetchall()
    require(len(bookings)+len(walks)<=5000,'capacity_observation_limit',409)
    def weight(start,resource):
        if start<created:return 0
        return next((weights.get(resource,0) for at,weights in revisions if at<=start),base.get(resource,0))
    return [v for v in [(x[0],x[1],weight(x[0],x[2])*number(json.loads(x[3]).get('capacity_units',1),1,20)) for x in bookings]+[(x[0],hi if x[2]=='serving' else x[1],weight(x[0],x[3])) for x in walks] if v[2]]
    
def idle(c,b,r,t):
    require(not c.execute("""SELECT 1 FROM commercial_requests q LEFT JOIN pcom_service_allocations a
        ON a.business_id=q.business_id AND a.request_id=q.id WHERE q.business_id=? AND q.resource_id=?
        AND q.state IN ('confirmed','completed') AND COALESCE(a.occupied_until,q.ends_at)>? LIMIT 1""",(b,r,t)).fetchone(),'capacity_resource_busy',409)
    require(not c.execute("SELECT 1 FROM pcom_walkins WHERE business_id=? AND resource_id=? AND (state='serving' OR (state='completed' AND occupied_until>?)) LIMIT 1",(b,r,t)).fetchone(),'capacity_resource_busy',409)

def peak(intervals,lo,hi):
    points=[]
    for interval in intervals:
        start,end=interval[:2];weight=interval[2] if len(interval)==3 else 1
        start=max(start,lo);end=min(end,hi)
        if start<end:points.extend(((start,weight),(end,-weight)))
    count=maximum=0
    for _,delta in sorted(points):
        count+=delta;maximum=max(maximum,count)
    return maximum

def guard(c,b,r,lo,hi,units=1):
    units=number(units,1,20)
    g=group_for(c,b,r)
    require(g or units==1,'capacity_group_required',409)
    if g and g['revision']:require(lo>=g['effective_at'],'capacity_revision_boundary',409)
    if g:require(peak(occupancy(c,b,g['id'],lo,hi),lo,hi)+g['weights'][r]*units<=g['capacity'],'shared_capacity_conflict',409)

class Capacity:
    def __init__(self,path):self.path=path
    def revise(self,u,b,g,d):
        with write(self.path) as c:
            Identity.membership(c,b,u,('owner',))
            original=c.execute('SELECT * FROM booking_capacity_groups WHERE business_id=? AND id=?',(b,g)).fetchone()
            require(original,'not_found',404);old=config(c,b,original)
            require(set(d)=={'expected_revision','capacity','weights'} and type(d['expected_revision']) is int,'invalid_capacity_revision')
            require(d['expected_revision']==old['revision'],'stale_revision',409)
            limit=number(d['capacity'],1,20);weights=d['weights']
            require(isinstance(weights,dict) and 2<=len(weights)<=20,'invalid_capacity_weights')
            for r in weights:ref(r)
            changed=set(weights)!=set(old['resource_ids'])
            t=now()
            if changed:
                for r in set(weights)|set(old['resource_ids']):
                    require(c.execute('SELECT 1 FROM booking_resources WHERE business_id=? AND id=?',(b,r)).fetchone(),'not_found',404)
                    member=group_for(c,b,r)
                    require(not member or member['id']==g,'capacity_membership_exists',409)
                    idle(c,b,r,t)
                history=set(old['resource_ids'])
                history.update(x[0] for x in c.execute('SELECT resource_id FROM booking_capacity_members WHERE business_id=? AND group_id=?',(b,g)))
                for row in c.execute('SELECT weights FROM booking_capacity_revisions WHERE business_id=? AND group_id=?',(b,g)):history.update(json.loads(row[0]))
                require(len(history|set(weights))<=100,'capacity_history_limit',409)
            weights={r:number(n,1,limit) for r,n in weights.items()}
            # Reconfiguration must not reprice or reinterpret any occupied/future slot.
            require(not occupancy(c,b,g,t,4102444800),'capacity_resource_busy',409)
            rev=old['revision']+1
            require(rev<=1000,'capacity_revision_limit',409)
            c.execute('INSERT INTO booking_capacity_revisions VALUES (?,?,?,?,?,?,?)',(b,g,rev,limit,json.dumps(weights,sort_keys=True,separators=(',',':')),u,t))
            audit(c,b,u,'capacity.group.revise',g)
            return config(c,b,original)

    def groups(self,u,b,d=None):
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None:c.execute('BEGIN')
            Identity.membership(c,b,u,('owner','manager'))
            if d is not None:
                require(set(d)=={'branch_id','label','capacity','resource_ids'},'invalid_capacity_group')
                branch=ref(d['branch_id']);label=string(d['label']);ids=d['resource_ids']
                require(isinstance(ids,list) and 2<=len(ids)<=20,'invalid_capacity_members')
                ids=[ref(x) for x in ids];require(len(set(ids))==len(ids),'invalid_capacity_members')
                limit=number(d['capacity'],1,len(ids));t=now()
                require(c.execute('SELECT 1 FROM branches WHERE business_id=? AND id=?',(b,branch)).fetchone(),'not_found',404)
                require(c.execute('SELECT COUNT(*) FROM booking_capacity_groups WHERE business_id=?',(b,)).fetchone()[0]<100,'capacity_group_limit',409)
                for r in ids:
                    require(c.execute('SELECT 1 FROM booking_resources WHERE business_id=? AND branch_id=? AND id=?',(b,branch,r)).fetchone(),'not_found',404)
                    require(not group_for(c,b,r),'capacity_membership_exists',409)
                    require(not c.execute("""SELECT 1 FROM commercial_requests q LEFT JOIN pcom_service_allocations a
                        ON a.business_id=q.business_id AND a.request_id=q.id WHERE q.business_id=? AND q.resource_id=?
                        AND q.state IN ('confirmed','completed') AND COALESCE(a.occupied_until,q.ends_at)>? LIMIT 1""",(b,r,t)).fetchone(),'capacity_resource_busy',409)
                    require(not c.execute("SELECT 1 FROM pcom_walkins WHERE business_id=? AND resource_id=? AND (state='serving' OR (state='completed' AND occupied_until>?)) LIMIT 1",(b,r,t)).fetchone(),'capacity_resource_busy',409)
                g=uid();c.execute('INSERT INTO booking_capacity_groups VALUES (?,?,?,?,?,?)',(g,b,branch,label,limit,t))
                for r in ids:c.execute('INSERT INTO booking_capacity_members VALUES (?,?,?)',(b,g,r))
                audit(c,b,u,'capacity.group.create',g)
            return {'items':[config(c,b,x) for x in c.execute('SELECT id,branch_id,label,capacity,created_at FROM booking_capacity_groups WHERE business_id=? ORDER BY id LIMIT 100',(b,))],'configuration_immutable':True,'membership_immutable':False,'membership_revision_requires_idle':True,'capacity_revision_supported':True}
