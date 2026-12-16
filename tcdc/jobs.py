"""Durable, fenced foundation jobs. No external effects or arbitrary handlers."""
import json
import time
import uuid
from .db import connect
from .identity import write


class Jobs:
    MAX_ATTEMPTS = 3
    MAX_SWEEP = 32
    KIND = 'foundation.noop'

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
            row = c.execute("""SELECT attempts FROM jobs WHERE id=? AND state='running'
                AND lease_token=? AND lease_until>?""",(job['id'],job['lease_token'],now)).fetchone()
            if row is None:
                return False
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
        # Only an internal no-op is approved. Future effectful handlers require
        # a transactional effect ledger/outbox and independent authorization.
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
            return [{'id':r['id'],'kind':self.KIND if r['kind']==self.KIND else 'unapproved',
                     'attempts':r['attempts'],'created_at':r['created_at'],
                     'reason':r['last_error'] if r['last_error'] in ('attempt limit','handler failed') else 'unknown'}
                    for r in c.execute("""SELECT id,kind,attempts,created_at,last_error FROM jobs
                        WHERE state='dead' ORDER BY created_at,id LIMIT ?""",(limit,))]
