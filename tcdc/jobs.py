"""Durable, fenced foundation jobs. No external effects or arbitrary handlers."""
import json
import time
import uuid
import re
from .db import connect
from .identity import write, active_session, Fault


class Jobs:
    MAX_ATTEMPTS = 3
    MAX_SWEEP = 32
    KIND = 'foundation.noop'
    EXPIRY = 'inventory.expire_branch'

    def __init__(self, path, clock=time.time):
        self.path, self.clock = path, clock

    @staticmethod
    def _guard(c):
        if c.execute("SELECT 1 FROM system_metadata WHERE key='restore_quarantine'").fetchone():
            raise ValueError('Quarantined job queue')

    def enqueue(self, kind, payload):
        if kind != self.KIND:
            raise ValueError('Unapproved job type')
        body = json.dumps(payload, allow_nan=False)
        if len(body.encode('utf-8')) > 4096:
            raise ValueError('Payload too large')
        key = uuid.uuid4().hex
        with write(self.path) as c:
            self._guard(c)
            now = int(self.clock())
            c.execute("INSERT INTO jobs(id,kind,payload,state,available_at,created_at) VALUES(?,?,?,'queued',?,?)",
                      (key,kind,body,now,now))
        return key

    def enqueue_expiry(self,token,business,branch,limit=100):
        from .inventory import Inventory
        if type(limit) is not int or not 1<=limit<=100:
            raise Fault(400,'invalid_limit')
        if not all(isinstance(x,str) and re.fullmatch(r'[a-f0-9]{32}',x) for x in (business,branch)):
            raise Fault(400,'invalid_reference')
        with write(self.path) as c:
            self._guard(c)
            actor=active_session(c,token)['id']
            Inventory(self.path).auth(c,actor,business,branch,True)
            payload=json.dumps({'actor':actor,'business':business,'branch':branch,'limit':limit},sort_keys=True,separators=(',',':'))
            row=c.execute("SELECT id FROM jobs WHERE kind=? AND payload=? AND state IN ('queued','running') ORDER BY created_at,id LIMIT 1",(self.EXPIRY,payload)).fetchone()
            if row:return {'job_id':row[0],'deduplicated':True}
            if c.execute("SELECT COUNT(*) FROM jobs WHERE kind=? AND state IN ('queued','running')",(self.EXPIRY,)).fetchone()[0]>=1000:
                raise Fault(409,'expiry_queue_capacity')
            key=uuid.uuid4().hex;t=int(self.clock())
            c.execute("INSERT INTO jobs(id,kind,payload,state,available_at,created_at) VALUES(?,?,?,'queued',?,?)",(key,self.EXPIRY,payload,t,t))
            return {'job_id':key,'deduplicated':False}

    def execute_expiry(self,job):
        # Do not trust the caller's job payload. Read the current lease and stored
        # authorization; effect and successful completion commit together.
        from .inventory import Inventory
        class LeaseLost(Exception):pass
        try:
            with write(self.path) as c:
                self._guard(c);t=int(self.clock())
                row=c.execute("SELECT kind,payload FROM jobs WHERE id=? AND state='running' AND lease_token=? AND lease_until>?",(job['id'],job['lease_token'],t)).fetchone()
                if not row:return 'lease_lost'
                if row['kind']!=self.EXPIRY:raise ValueError('Invalid expiry job')
                if len(row['payload'].encode('utf-8'))>4096:raise ValueError('Invalid expiry payload')
                data=json.loads(row['payload'],parse_constant=self._invalid_constant)
                if not isinstance(data,dict) or set(data)!={'actor','business','branch','limit'} or not all(isinstance(data[k],str) and re.fullmatch(r'[a-f0-9]{32}',data[k]) for k in ('actor','business','branch')) or type(data['limit']) is not int or not 1<=data['limit']<=100:
                    raise ValueError('Invalid expiry payload')
                # Authorization is rechecked after acquiring the write boundary.
                # Actor is the requesting merchant, not an invented system user.
                Inventory(self.path).sweep_branch_in_transaction(c,data['actor'],data['business'],data['branch'],data['limit'],t=t,reason='authorized expiry job '+job['id'])
                done=int(self.clock())
                if c.execute("UPDATE jobs SET state='done',available_at=?,lease_until=NULL,lease_token=NULL,last_error=NULL WHERE id=? AND state='running' AND lease_token=? AND lease_until>?",(done,job['id'],job['lease_token'],done)).rowcount!=1:
                    raise LeaseLost()
            return 'completed'
        except LeaseLost:return 'lease_lost'
        except (Fault,ValueError,RecursionError):
            return 'failed' if self.finish(job,False) else 'lease_lost'

    def claim(self, lease_seconds=30):
        if type(lease_seconds) is not int or not 1 <= lease_seconds <= 300:
            raise ValueError('Invalid lease')
        token = uuid.uuid4().hex
        with write(self.path) as c:
            self._guard(c)
            # Sample after obtaining the write boundary, not before lock contention.
            now = int(self.clock())
            # Bound recovery work per claim. Also terminalize inconsistent exhausted
            # queued records rather than leaving them permanently invisible.
            c.execute("""UPDATE jobs SET state='dead',lease_until=NULL,lease_token=NULL,last_error='attempt limit'
                WHERE id IN (SELECT id FROM jobs WHERE attempts>=? AND
                ((state='running' AND lease_until<=?) OR state='queued')
                ORDER BY created_at,id LIMIT ?)""",(self.MAX_ATTEMPTS,now,self.MAX_SWEEP))
            row = c.execute("""SELECT id FROM jobs WHERE attempts<? AND
                ((state='queued' AND available_at<=?) OR (state='running' AND lease_until<=?))
                ORDER BY created_at,id LIMIT 1""",(self.MAX_ATTEMPTS,now,now)).fetchone()
            if not row:
                return None
            c.execute("UPDATE jobs SET state='running',attempts=attempts+1,lease_until=?,lease_token=? WHERE id=?",
                      (now+lease_seconds,token,row['id']))
            return dict(c.execute('SELECT * FROM jobs WHERE id=?',(row['id'],)).fetchone())

    def finish(self, job, success):
        if type(success) is not bool:
            raise ValueError('Invalid job outcome')
        with write(self.path) as c:
            self._guard(c)
            now = int(self.clock())
            # The caller's attempts/kind/payload are not authoritative. Only the
            # matching unexpired lease can change state, exactly once.
            row = c.execute("""SELECT attempts,kind FROM jobs WHERE id=? AND state='running'
                AND lease_token=? AND lease_until>?""",(job['id'],job['lease_token'],now)).fetchone()
            if row is None:
                return False
            if success and row['kind']!=self.KIND:return False  # effectful completion only inside handler transaction
            attempts = row['attempts']
            state = 'done' if success else ('dead' if attempts>=self.MAX_ATTEMPTS else 'queued')
            r = c.execute("""UPDATE jobs SET state=?,available_at=?,lease_until=NULL,lease_token=NULL,last_error=?
                WHERE id=? AND state='running' AND lease_token=? AND lease_until>?""",
                (state,now+2**min(attempts,self.MAX_ATTEMPTS),None if success else 'handler failed',
                 job['id'],job['lease_token'],now))
            return r.rowcount == 1

    def process_one(self, lease_seconds=30):
        job = self.claim(lease_seconds)
        if job is None:
            return 'idle'
        if job['kind']==self.EXPIRY:return self.execute_expiry(job)
        # No external effectful handlers. Expiry uses atomic DB effect/completion.
        success = job['kind'] == self.KIND
        if success:
            try:
                if len(job['payload'].encode('utf-8')) > 4096:
                    raise ValueError('Invalid stored job payload size')
                json.loads(job['payload'], parse_constant=self._invalid_constant)
            except (ValueError, RecursionError):
                success = False
        if not self.finish(job,success):
            return 'lease_lost'
        return 'completed' if success else 'failed'

    @staticmethod
    def _invalid_constant(value):
        raise ValueError('Invalid job JSON')

    def run_once(self):
        # Preserve existing CLI semantics: whether work was claimed.
        return self.process_one() != 'idle'

    def status(self):
        """Internal aggregate visibility: no payload, identifier or lease token."""
        with connect(self.path) as c:
            c.execute('BEGIN')
            self._guard(c)
            now = int(self.clock())
            counts = {s:0 for s in ('queued','running','done','dead')}
            for row in c.execute('SELECT state,COUNT(*) AS total FROM jobs GROUP BY state'):
                counts[row['state']] = row['total']
            row = c.execute("""SELECT COUNT(*) AS total,MIN(available_at) AS oldest
                FROM jobs WHERE state='queued' AND available_at<=? AND attempts<?""",
                (now,self.MAX_ATTEMPTS)).fetchone()
            expired = c.execute("SELECT COUNT(*) FROM jobs WHERE state='running' AND lease_until<=?",
                                (now,)).fetchone()[0]
            exhausted = c.execute("SELECT COUNT(*) FROM jobs WHERE state='queued' AND attempts>=?",(self.MAX_ATTEMPTS,)).fetchone()[0]
            return dict(counts,ready=row['total'],expired=expired,exhausted_queued=exhausted,
                        oldest_ready_seconds=max(0,now-row['oldest']) if row['oldest'] is not None else 0)

    def dead_summary(self, limit=20):
        """Bounded redacted dead-letter inspection; never automatically redrive."""
        if type(limit) is not int or not 1 <= limit <= 100:
            raise ValueError('Invalid inspection limit')
        with connect(self.path) as c:
            c.execute('BEGIN')
            self._guard(c)
            return [{'id':r['id'],'kind':r['kind'] if r['kind'] in (self.KIND,self.EXPIRY) else 'unapproved',
                     'attempts':r['attempts'],'created_at':r['created_at'],
                     'reason':r['last_error'] if r['last_error'] in ('attempt limit','handler failed') else 'unknown'}
                    for r in c.execute("""SELECT id,kind,attempts,created_at,last_error FROM jobs
                        WHERE state='dead' ORDER BY created_at,id LIMIT ?""",(limit,))]
