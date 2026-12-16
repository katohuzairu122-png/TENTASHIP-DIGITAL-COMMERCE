import json, time, uuid
from .db import connect

class Jobs:
    MAX_ATTEMPTS=3
    def __init__(self,path,clock=time.time): self.path=path; self.clock=clock
    def enqueue(self,kind,payload):
        if kind!='foundation.noop': raise ValueError('Unapproved job type')
        body=json.dumps(payload,allow_nan=False)
        if len(body)>4096: raise ValueError('Payload too large')
        key=uuid.uuid4().hex; now=int(self.clock())
        with connect(self.path) as c:
            c.execute("INSERT INTO jobs(id,kind,payload,state,available_at,created_at) VALUES(?,?,?,'queued',?,?)",(key,kind,body,now,now))
        return key
    def claim(self,lease_seconds=30):
        if not 1<=lease_seconds<=300: raise ValueError('Invalid lease')
        now=int(self.clock()); token=uuid.uuid4().hex
        with connect(self.path) as c:
            c.execute('BEGIN IMMEDIATE')
            try:
                c.execute("UPDATE jobs SET state='dead',lease_until=NULL,lease_token=NULL,last_error='attempt limit' WHERE state='running' AND lease_until<=? AND attempts>=?",(now,self.MAX_ATTEMPTS))
                row=c.execute("SELECT id FROM jobs WHERE attempts<? AND ((state='queued' AND available_at<=?) OR (state='running' AND lease_until<=?)) ORDER BY created_at,id LIMIT 1",(self.MAX_ATTEMPTS,now,now)).fetchone()
                if not row: c.commit(); return None
                c.execute("UPDATE jobs SET state='running',attempts=attempts+1,lease_until=?,lease_token=? WHERE id=?",(now+lease_seconds,token,row['id']))
                result=dict(c.execute('SELECT * FROM jobs WHERE id=?',(row['id'],)).fetchone()); c.commit(); return result
            except BaseException: c.rollback(); raise
    def finish(self,job,success):
        now=int(self.clock()); state='done' if success else ('dead' if job['attempts']>=self.MAX_ATTEMPTS else 'queued')
        with connect(self.path) as c:
            r=c.execute("UPDATE jobs SET state=?, available_at=?,lease_until=NULL,lease_token=NULL,last_error=? WHERE id=? AND state='running' AND lease_token=? AND lease_until>?",(state,now+2**job['attempts'],None if success else 'handler failed',job['id'],job['lease_token'],now))
            return r.rowcount==1
    def run_once(self):
        job=self.claim()
        if job is None: return False
        self.finish(job,job['kind']=='foundation.noop'); return True
