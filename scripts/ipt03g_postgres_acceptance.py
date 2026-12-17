"""Cross-component integration on the existing disposable IPT-03 pool schema.

Runs after the preceding real PostgreSQL acceptance stages on the same CI cluster.
Never an arbitrary DSN or a production deployment.
"""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from tcdc.app import create_app
from tcdc.db import connect
from tcdc.jobs import Jobs
from tcdc.media_custody import MediaReplica, verify_inventory
from tcdc.monitoring import RuntimeMetrics, Thresholds, snapshot
from tcdc.pg_pool import PgPool
from tcdc.pg_runtime import PgTestConfig
from tcdc.release_gate import disposition
from tcdc.worker import Worker, Limits
from ipt03g_local_acceptance import loopback, request, require, denied


def main():
    with TemporaryDirectory(prefix='tcdc-ipt03g-pg-') as tmp:
        pool=PgPool(maximum=2)
        try:
            cfg=PgTestConfig('test',Path(tmp),schema='tcdc_ipt03_pool',pool=pool)
            replica=MediaReplica(cfg)
            metrics=RuntimeMetrics()
            q=Jobs(cfg.database)
            with connect(cfg.database) as c:
                rows=c.execute('SELECT id,business_id,png,sha256 FROM product_media_objects').fetchall()
            require(bool(rows),'preceding synthetic media absent')
            canonical=verify_inventory((r['png'],r['sha256']) for r in rows)
            row=rows[0]
            private=f"/api/v1/businesses/{row['business_id']}/images/{row['id']}"
            key=replica.key(row['business_id'],row['id'])
            with loopback(lambda _:metrics.wrap(create_app(cfg,media_replica=replica))) as port:
                require(request(port,'/api/v1/ready')[0]==200,'pooled readiness')
                require(request(port,private)[0]==401,'private media anonymous access')
                require(not (replica.objects.root/key).exists(),'unauthorized replica materialization')
                # Explicit internal reconciliation from verified canonical data.
                require(replica.read_verified(row['business_id'],row['id'],row['png'],row['sha256'])==row['png'],'replica')
                (replica.objects.root/key).unlink()
                require(replica.read_verified(row['business_id'],row['id'],row['png'],row['sha256'])==row['png'],'replica recovery')
                baseline=q.status()
                q.enqueue('foundation.noop',{'synthetic':'private-fixture'})
                before=snapshot(cfg,metrics=metrics,limits=Thresholds(ready_jobs=1))
                require('JOB_BACKLOG' in before['alerts'],'backlog')
                require(before['media']['canonical_bytes']==canonical['bytes'],'canonical size')
                require(before['pool']['completed_leases']>0,'pool evidence')
                result=Worker(cfg,Limits(max_jobs=1,max_idle=1)).run()
                require(result['completed']==1,'pooled worker')
                after=snapshot(cfg,metrics=metrics)
                require(after['jobs']['done']==baseline['done']+1 and after['jobs']['queued']==baseline['queued'],'durable state')
                require(after['runtime']['requests']==2 and after['runtime']['client_errors']==1,'HTTP counters')
                require('private-fixture' not in json.dumps(after),'privacy')
                require(after['provider_billing']['actual_minor'] is None,'no fabricated billing')
                require(request(port,'/api/v1/ready')[0]==200,'post-worker readiness')
            require(pool.snapshot()['leased']==0,'leaked leases')
            require(disposition(cfg)['decision']=='NO_GO','release authority')
            print(json.dumps({'block':'IPT-03G','scope':'pooled_postgresql_synthetic_only',
                              'status':'PASS','canonical_media_objects':canonical['objects'],
                              'pool_peak':pool.snapshot()['peak'],'completed_jobs':result['completed'],
                              'production_ready':False,'spend_authorized':False},sort_keys=True))
        finally:pool.close()
        require(pool.snapshot()['total']==0,'pool shutdown')


if __name__=='__main__':
    main()
