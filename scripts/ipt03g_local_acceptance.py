"""IPT-03G portable consolidated local infrastructure rehearsal.

Creates only disposable, synthetic material under a temporary directory.
No pre-existing workspace, provider, credentials, deployment or shared DB.
"""
from contextlib import contextmanager
import http.client
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from wsgiref.simple_server import make_server, WSGIRequestHandler

from tcdc.app import create_app
from tcdc.backup import snapshot as backup, rehearse, sha
from tcdc.config import Config
from tcdc.cost_controls import estimate
from tcdc.db import connect, restore_quarantined
from tcdc.environment import validate_settings
from tcdc.jobs import Jobs
from tcdc.monitoring import RuntimeMetrics, Thresholds, snapshot
from tcdc.release_gate import disposition
from tcdc.runtime import bounded_app
from tcdc.staging import initialize, checked_config
from tcdc.worker import Limits, Worker


def require(condition, label):
    if not condition:
        raise AssertionError(label)


class Quiet(WSGIRequestHandler):
    def log_message(self, *args):
        pass


@contextmanager
def loopback(factory):
    # Bind before creating the application so its host validation has the actual port.
    with make_server('127.0.0.1',0,None,handler_class=Quiet) as server:
        server.set_app(factory(server.server_port))
        thread=Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            thread.join(timeout=5)
            require(not thread.is_alive(),'loopback shutdown')


def request(port,path,method='GET',headers=None):
    conn=http.client.HTTPConnection('127.0.0.1',port,timeout=3)
    try:
        conn.request(method,path,headers=headers or {})
        r=conn.getresponse()
        return r.status,r.read()
    finally:
        conn.close()


def denied(action,label):
    try:
        action()
    except ValueError:
        return
    raise AssertionError(label)


def run():
    if os.environ.get('TCDC_ENV')!='test':
        raise ValueError('Explicit test environment required')
    validate_settings('test')
    checks=[]
    with TemporaryDirectory(prefix='tcdc-ipt03g-') as tmp:
        root=Path(tmp)/'staging'
        ready=initialize(root)
        require(ready['local_ready'] and not ready['release_ready'],'fresh readiness')
        cfg=checked_config(root)
        denied(lambda:Config('production',root),'production admitted')
        denied(lambda:checked_config(Path(tmp)/'missing'),'unmarked workspace admitted')
        checks.append('environment_and_schema')
        q=Jobs(cfg.database)
        for _ in range(3):q.enqueue('foundation.noop',{'synthetic':'private-fixture'})
        metrics=RuntimeMetrics()
        with loopback(lambda port:bounded_app(checked_config(root,port),metrics=metrics)) as port:
            require(request(port,'/health/live')[0]==200,'liveness')
            require(request(port,'/health/ready')[0]==200,'readiness')
            require(request(port,'/merchant/personal')[0]==200,'merchant shell')
            require(request(port,'/health/live',headers={'X-Forwarded-Proto':'https'})[0]==400,'proxy spoof')
            require(request(port,'/health/live',headers={'Host':'invalid.example'})[0]==400,'host spoof')
            require(request(port,'/metrics')[0]==404,'public metrics exposed')
            checks.append('loopback_http_and_transport')
            before=snapshot(cfg,metrics=metrics,limits=Thresholds(ready_jobs=1))
            require(before['jobs']['queued']==3 and 'JOB_BACKLOG' in before['alerts'],'backlog evidence')
            result=Worker(cfg,Limits(max_jobs=2,max_idle=1)).run()
            require(result['completed']==2 and result['claimed']==2,'bounded worker')
            after=snapshot(cfg,metrics=metrics)
            require(after['jobs']['done']==2 and after['jobs']['queued']==1,'durable worker state')
            require(after['runtime']['requests']==6 and after['runtime']['client_errors']==3,'aggregate HTTP evidence')
            require('private-fixture' not in json.dumps(after) and str(root) not in json.dumps(after),'report privacy')
            require(after['provider_billing']['actual_minor'] is None and not after['provider_billing']['spend_authorized'],'billing boundary')
            checks.append('worker_and_monitoring')
            scenario=estimate(currency='USD',period='month',budget_minor=10,
                              lines=[{'unit':'requests','quantity':1001,'rate_minor':10,'rate_units':1000}])
            require(scenario['estimated_minor']==11 and scenario['over_budget'] and
                    scenario['actual_minor'] is None and not scenario['spend_authorized'],'cost scenario')
            checks.append('cost_controls')
            src=Path(tmp)/'snapshot';out=Path(tmp)/'restored'
            backup(cfg,src);digest=sha(src/'snapshot.sqlite3')
            restored=rehearse(cfg,src,out)
            require(restored['restore_quarantined'] and sha(src/'snapshot.sqlite3')==digest,'offline restore')
            (out/'rehearsal.sqlite3').rename(out/'tcdc.sqlite3')
            rc=Config('test',out)
            require(restore_quarantined(rc.database),'restored quarantine')
            denied(lambda:create_app(rc),'restored app admitted')
            require(request(port,'/health/ready')[0]==200,'source remained ready')
            checks.append('offline_recovery')
            # Deliberately quarantine only our ephemeral source, never an existing workspace.
            with connect(cfg.database) as c:
                c.execute("INSERT INTO system_metadata VALUES ('restore_quarantine','offline_only')")
            require(request(port,'/health/live')[0]==200,'quarantine liveness')
            require(request(port,'/health/ready')[0]==503,'quarantine readiness')
            require(request(port,'/merchant/personal')[0]==503,'quarantine domain')
            denied(lambda:Worker(cfg),'quarantined worker admitted')
            denied(lambda:snapshot(cfg),'quarantined observation admitted')
            checks.append('quarantine_and_rollback_boundary')
        release=disposition(cfg)
        require(release['decision']=='NO_GO' and not release['release_ready'] and
                not release['owner_authorized'] and len(release['gates'])==13 and
                all(g['status']=='open' for g in release['gates']),'release gate')
        checks.append('release_authority')
    return {'block':'IPT-03G','scope':'portable_sqlite_synthetic_only',
            'checks':checks,'passed':len(checks),'status':'PASS',
            'metrics':{'requests_before_quarantine':after['runtime']['requests'],
                       'completed_jobs':after['jobs']['done'],
                       'queued_jobs':after['jobs']['queued'],
                       'database_bytes':after['database']['bytes']},
            'production_ready':False,'spend_authorized':False,'release_gates_open':13,
            'not_exercised':['Gunicorn_POSIX','PostgreSQL','POSIX_private_replica','browser','hosted_deployment']}


if __name__=='__main__':
    print(json.dumps(run(),sort_keys=True))
