import json
import os
from pathlib import Path
import tempfile
import subprocess
import sys
import unittest
from wsgiref.util import setup_testing_defaults
from tcdc.config import Config
from tcdc.db import connect
from tcdc.jobs import Jobs
from tcdc.monitoring import RuntimeMetrics, Thresholds, snapshot, alerts
from tcdc.cost_controls import estimate
from tcdc.runtime import bounded_app
from tcdc.staging import initialize, checked_config


class ObservationTests(unittest.TestCase):
    def test_actual_staging_observation_and_privacy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/'staging';initialize(root);cfg=checked_config(root)
            q=Jobs(cfg.database);q.enqueue('foundation.noop',{'private':'hidden payload'})
            m=RuntimeMetrics()
            app=bounded_app(cfg,metrics=m)
            def call(path):
                e={};setup_testing_defaults(e)
                e.update(PATH_INFO=path,HTTP_HOST='127.0.0.1',REMOTE_ADDR='127.0.0.1')
                result=[];body=b''.join(app(e,lambda s,h:result.append(s)))
                return result[0],body
            self.assertEqual(call('/health/live')[0],'200 OK')
            self.assertEqual(call('/private-identifier')[0],'404 Not Found')
            report=snapshot(cfg,metrics=m,limits=Thresholds(ready_jobs=1,database_bytes=1))
            self.assertEqual(report['runtime']['requests'],2)
            self.assertEqual(report['runtime']['client_errors'],1)
            self.assertEqual(report['runtime']['inflight'],0)
            self.assertGreater(report['runtime']['response_bytes'],0)
            self.assertIn('JOB_BACKLOG',report['alerts'])
            self.assertIn('DATABASE_USAGE',report['alerts'])
            self.assertNotIn('hidden payload',json.dumps(report))
            self.assertNotIn('private-identifier',json.dumps(report))
            self.assertNotIn(str(root),json.dumps(report))
            self.assertIsNone(report['provider_billing']['actual_minor'])
            self.assertFalse(report['provider_billing']['spend_authorized'])
            self.assertEqual(q.status()['queued'],1)
            proc=subprocess.run([sys.executable,'-m','tcdc.monitoring',str(root)],
                                env=dict(os.environ,TCDC_ENV='staging'),capture_output=True,text=True,timeout=10)
            self.assertEqual(proc.returncode,0,proc.stderr)
            self.assertEqual(json.loads(proc.stdout)['jobs']['queued'],1)
            with connect(cfg.database) as c:
                c.execute("INSERT INTO system_metadata VALUES ('restore_quarantine','offline_only')")
            self.assertEqual(call('/merchant')[0],'503 Service Unavailable')
            self.assertEqual(m.snapshot()['server_errors'],1)
            with self.assertRaises(ValueError):snapshot(cfg)

    def test_abort_and_thresholds(self):
        m=RuntimeMetrics()
        def bad(e,start):
            start('200 OK',[])
            yield b'a'
            raise RuntimeError('private exception')
        with self.assertRaises(RuntimeError):list(m.wrap(bad)({},lambda *_:None))
        self.assertEqual(m.snapshot()['aborted'],1)
        self.assertEqual(m.snapshot()['inflight'],0)
        self.assertNotIn('private exception',str(m.snapshot()))
        for kw in ({'pool_percent':101},{'media_bytes':0},{'min_requests':True}):
            with self.assertRaises(ValueError):Thresholds(**kw)

    def test_unmarked_target(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):snapshot(Config('test',Path(tmp)))
            with self.assertRaises(ValueError):snapshot(Config('staging',Path(tmp)))


class CostScenarioTests(unittest.TestCase):
    def test_integer_cost_and_no_authority(self):
        report=estimate(currency='USD',period='month',budget_minor=10,lines=[
            {'unit':'requests','quantity':1001,'rate_minor':10,'rate_units':1000},
            {'unit':'storage_byte_hours','quantity':0,'rate_minor':5,'rate_units':1000}])
        self.assertEqual(report['estimated_minor'],11)
        self.assertTrue(report['over_budget'])
        self.assertIsNone(report['actual_minor'])
        self.assertFalse(report['spend_authorized'])
        self.assertFalse(report['provider_connected'])

    def test_missing_and_invalid_rates(self):
        line={'unit':'requests','quantity':10,'rate_minor':1,'rate_units':1}
        for lines in ([],[line,line],[line|{'rate_units':0}],[line|{'rate_minor':-1}],
                      [line|{'quantity':True}],[line|{'unit':'unknown'}]):
            with self.assertRaises(ValueError):estimate(currency='USD',period='month',lines=lines)
        self.assertIsNone(estimate(currency='UGX',period='day',lines=[line])['over_budget'])
