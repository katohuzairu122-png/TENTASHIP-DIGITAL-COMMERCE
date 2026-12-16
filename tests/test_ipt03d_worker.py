import json
import os
from pathlib import Path
import subprocess
import signal
import time
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from threading import Event
import unittest
from tcdc.config import Config
from tcdc.db import connect
from tcdc.jobs import Jobs
from tcdc.staging import initialize, checked_config
from tcdc.worker import Worker, Limits


class WorkerTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)/'staging'
        initialize(self.root)
        self.cfg=checked_config(self.root)
        self.now=100
        self.q=Jobs(self.cfg.database,lambda:self.now)

    def test_fencing_and_authoritative_attempts(self):
        key=self.q.enqueue('foundation.noop',{'private':'never log'})
        a=self.q.claim(1)
        self.now+=1
        b=self.q.claim(1)
        self.assertEqual(a['id'],b['id'])
        self.assertFalse(self.q.finish(a,True))
        self.assertTrue(self.q.finish(b|{'attempts':999},False))
        self.assertFalse(self.q.finish(b,True))
        self.assertEqual(self.q.status()['queued'],1)
        self.assertIsNone(self.q.claim())
        self.now+=4
        c=self.q.claim(1)
        self.assertEqual(c['attempts'],3)
        self.now+=1
        self.assertIsNone(self.q.claim())
        self.assertEqual(self.q.status()['dead'],1)
        dead=self.q.dead_summary()
        self.assertEqual(dead[0]['id'],key)
        self.assertEqual(dead[0]['reason'],'attempt limit')
        self.assertNotIn('private',str(dead))
        self.assertNotIn('lease_token',str(dead))
        self.assertFalse(self.q.finish(c,True))

    def test_bounded_sweep(self):
        for _ in range(35):self.q.enqueue('foundation.noop',{})
        with connect(self.cfg.database) as c:
            c.execute("UPDATE jobs SET attempts=3")
        self.assertIsNone(self.q.claim())
        self.assertEqual(self.q.status()['dead'],32)
        self.assertEqual(self.q.status()['exhausted_queued'],3)
        self.assertIsNone(self.q.claim())
        self.assertEqual(self.q.status()['dead'],35)

    def test_concurrent_claim_and_finish(self):
        for _ in range(10):self.q.enqueue('foundation.noop',{})
        def consume(_):
            job=self.q.claim()
            if job:
                self.assertTrue(self.q.finish(job,True))
                self.assertFalse(self.q.finish(job,True))
                return job['id']
        with ThreadPoolExecutor(max_workers=4) as pool:
            claimed=list(pool.map(consume,range(14)))
        ids=[i for i in claimed if i]
        self.assertEqual(len(ids),10)
        self.assertEqual(len(set(ids)),10)
        self.assertEqual(self.q.status()['done'],10)

    def test_worker_budget_and_stop(self):
        q=Jobs(self.cfg.database)
        for _ in range(3):q.enqueue('foundation.noop',{})
        worker=Worker(self.cfg,Limits(max_jobs=2,max_idle=1))
        result=worker.run()
        self.assertEqual(result['completed'],2)
        self.assertEqual(q.status()['queued'],1)
        stop=Event();stop.set()
        result=Worker(self.cfg,stop=stop).run()
        self.assertEqual(result['reason'],'stopped')
        self.assertEqual(result['claimed'],0)
        self.assertEqual(Worker(self.cfg,Limits(max_idle=1)).run()['completed'],1)
        self.assertEqual(q.status()['done'],3)

    def test_unknown_or_invalid_payload_never_succeeds(self):
        with connect(self.cfg.database) as c:
            c.execute("INSERT INTO jobs(id,kind,payload,state,available_at,created_at) VALUES(?,?,?,'queued',0,0)",
                      ('bad','external.payment','{"private":"secret"}'))
            c.execute("INSERT INTO jobs(id,kind,payload,state,available_at,created_at) VALUES(?,?,?,'queued',0,0)",
                      ('invalid','foundation.noop','NaN'))
        for _ in range(3):
            self.assertEqual(self.q.process_one(),'failed')
            self.assertEqual(self.q.process_one(),'failed')
            self.now+=10
        self.assertEqual(self.q.status()['dead'],2)
        self.assertNotIn('secret',str(self.q.dead_summary()))
        self.assertNotIn('external.payment',str(self.q.dead_summary()))

    def test_quarantine_blocks_mutation_and_visibility(self):
        job_id=self.q.enqueue('foundation.noop',{})
        job=self.q.claim()
        with connect(self.cfg.database) as c:
            c.execute("INSERT INTO system_metadata(key,value) VALUES('restore_quarantine','offline_only')")
        for fn in (lambda:self.q.enqueue('foundation.noop',{}),self.q.claim,
                   lambda:self.q.finish(job,True),self.q.status,self.q.dead_summary,
                   lambda:Worker(self.cfg)):
            with self.assertRaises(ValueError):fn()
        with connect(self.cfg.database) as c:
            self.assertEqual(c.execute('SELECT state FROM jobs WHERE id=?',(job_id,)).fetchone()[0],'running')

    def test_process_exit_leaves_recoverable_lease(self):
        key=self.q.enqueue('foundation.noop',{})
        code=("import os,sys; from pathlib import Path; from tcdc.jobs import Jobs; "
              "q=Jobs(Path(sys.argv[1]),lambda:100); "
              "assert q.claim(5)['id']==sys.argv[2]; os._exit(0)")
        p=subprocess.run([sys.executable,'-c',code,str(self.cfg.database),key],
                         capture_output=True,text=True,timeout=10)
        self.assertEqual(p.returncode,0,p.stderr)
        self.assertEqual(self.q.status()['running'],1)
        self.assertIsNone(self.q.claim())
        self.now=105
        recovered=self.q.claim()
        self.assertEqual(recovered['id'],key)
        self.assertEqual(recovered['attempts'],2)
        self.assertTrue(self.q.finish(recovered,True))
        self.assertEqual(self.q.status()['done'],1)

    @unittest.skipUnless(os.name=='posix','POSIX signal acceptance')
    def test_cli_sigterm_graceful_stop(self):
        q=Jobs(self.cfg.database)
        q.enqueue('foundation.noop',{})
        env=dict(os.environ,TCDC_ENV='staging',TCDC_HOST='127.0.0.1')
        cmd=[sys.executable,'-m','tcdc.worker','run',str(self.root),
             '--idle-seconds','10','--max-idle','10']
        with subprocess.Popen(cmd,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True) as p:
            try:
                deadline=time.monotonic()+8
                while time.monotonic()<deadline and q.status()['done']!=1 and p.poll() is None:
                    time.sleep(.05)
                self.assertEqual(q.status()['done'],1)
                p.send_signal(signal.SIGTERM)
                out,err=p.communicate(timeout=5)
                self.assertEqual(p.returncode,0,err)
                result=json.loads(out)
                self.assertEqual(result['reason'],'stopped')
                self.assertEqual(result['completed'],1)
                self.assertEqual(q.status()['running'],0)
            finally:
                if p.poll() is None:p.kill();p.communicate()

    def test_cli_and_limits(self):
        for args in ({'max_cycles':101},{'max_jobs':0},{'idle_seconds':0},{'lease_seconds':61},{'max_idle':True}):
            with self.assertRaises(ValueError):Limits(**args)
        with self.assertRaises(ValueError):Worker(Config('test',self.root))
        env=dict(os.environ,TCDC_ENV='staging',TCDC_HOST='127.0.0.1')
        cmd=[sys.executable,'-m','tcdc.worker']
        p=subprocess.run(cmd+['status',str(self.root)],env=env,capture_output=True,text=True,timeout=10)
        self.assertEqual(p.returncode,0,p.stderr)
        self.assertEqual(json.loads(p.stdout)['queued'],0)
        p=subprocess.run(cmd+['run',str(self.root/'missing')],env=env,capture_output=True,text=True,timeout=10)
        self.assertNotEqual(p.returncode,0)
        self.assertFalse((self.root/'missing').exists())
        p=subprocess.run(cmd+['run',str(self.root)],env=env|{'TCDC_ENV':'production'},capture_output=True,text=True,timeout=10)
        self.assertNotEqual(p.returncode,0)
