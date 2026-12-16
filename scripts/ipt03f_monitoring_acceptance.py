"""Real pooled PostgreSQL monitoring of synthetic resources."""
from pathlib import Path
from tempfile import TemporaryDirectory
from tcdc.pg_pool import PgPool
from tcdc.pg_runtime import PgTestConfig
from tcdc.jobs import Jobs
from tcdc.monitoring import snapshot, Thresholds


def main():
    with TemporaryDirectory() as tmp:
        pool=PgPool(maximum=2)
        try:
            # Earlier worker acceptance intentionally quarantines jobs schema.
            # Use the existing, non-quarantined synthetic application pool schema.
            cfg=PgTestConfig('test',Path(tmp),schema='tcdc_ipt03_pool',pool=pool)
            q=Jobs(cfg.database)
            q.enqueue('foundation.noop',{'private':'not observed'})
            report=snapshot(cfg,limits=Thresholds(ready_jobs=1,database_bytes=1))
            assert report['database']['bytes']>0 and report['database']['scope']=='schema_relation_total'
            assert report['media']['objects']>0
            assert report['media']['canonical_bytes']>0
            assert report['pool']['maximum']==2
            assert report['pool']['completed_leases']>0
            assert report['pool']['lease_ms']>=0 and report['pool']['acquisition_ms']>=0
            assert 'JOB_BACKLOG' in report['alerts'] and 'DATABASE_USAGE' in report['alerts']
            assert report['provider_billing']['actual_minor'] is None
            assert not report['provider_billing']['spend_authorized']
            assert 'not observed' not in str(report)
            assert pool.snapshot()['leased']==0
            print('PASS actual PostgreSQL aggregate resource observation and advisory thresholds')
        finally:pool.close()


if __name__=='__main__':main()
