"""Shared, unit-count capacity over existing booking and walk-in occupancy.

All allocation decisions must execute under the existing serialized write
boundary. Individual resource exclusivity is unchanged. Half-open intervals.
"""
from .identity import Identity,Fault,write,now,uid,audit
from .db import connect
from .requests import ref,string,number,require

def group_for(c,b,r):
    return c.execute("""SELECT g.* FROM booking_capacity_groups g JOIN booking_capacity_members m
        ON m.business_id=g.business_id AND m.group_id=g.id WHERE m.business_id=? AND m.resource_id=?""",(b,r)).fetchone()

def occupancy(c,b,g,lo,hi):
    bookings=c.execute("""SELECT COALESCE(a.occupied_from,q.starts_at),COALESCE(a.occupied_until,q.ends_at)
        FROM booking_capacity_members m JOIN commercial_requests q ON q.business_id=m.business_id AND q.resource_id=m.resource_id
        LEFT JOIN pcom_service_allocations a ON a.business_id=q.business_id AND a.request_id=q.id
        WHERE m.business_id=? AND m.group_id=? AND q.state IN ('confirmed','completed')
        AND COALESCE(a.occupied_from,q.starts_at)<? AND COALESCE(a.occupied_until,q.ends_at)>? LIMIT 5001""",(b,g,hi,lo)).fetchall()
    walks=c.execute("""SELECT w.occupied_from,w.occupied_until,w.state FROM booking_capacity_members m
        JOIN pcom_walkins w ON w.business_id=m.business_id AND w.resource_id=m.resource_id
        WHERE m.business_id=? AND m.group_id=? AND w.occupied_from<? AND
        (w.state='serving' OR (w.state='completed' AND w.occupied_until>?)) LIMIT 5001""",(b,g,hi,lo)).fetchall()
    require(len(bookings)+len(walks)<=5000,'capacity_observation_limit',409)
    return [(x[0],x[1]) for x in bookings]+[(x[0],hi if x[2]=='serving' else x[1]) for x in walks]

def peak(intervals,lo,hi):
    points=[]
    for start,end in intervals:
        start=max(start,lo);end=min(end,hi)
        if start<end:points.extend(((start,1),(end,-1)))
    count=maximum=0
    for _,delta in sorted(points):
        count+=delta;maximum=max(maximum,count)
    return maximum

def guard(c,b,r,lo,hi):
    g=group_for(c,b,r)
    if g:require(peak(occupancy(c,b,g['id'],lo,hi),lo,hi)<g['capacity'],'shared_capacity_conflict',409)

class Capacity:
    def __init__(self,path):self.path=path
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
            return {'items':[dict(x)|{'resource_ids':[m[0] for m in c.execute('SELECT resource_id FROM booking_capacity_members WHERE business_id=? AND group_id=? ORDER BY resource_id',(b,x['id']))]} for x in c.execute('SELECT id,branch_id,label,capacity,created_at FROM booking_capacity_groups WHERE business_id=? ORDER BY id LIMIT 100',(b,))],'configuration_immutable':True}
