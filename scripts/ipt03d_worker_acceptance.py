"""Real disposable PostgreSQL worker concurrency, recovery and budgets."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from tcdc import pg_rehearsal as pg
from tcdc.pg_pool import PgPool
from tcdc.pg_runtime import PgTestConfig
from tcdc.jobs import Jobs
from tcdc.worker import Worker, Limits
from tcdc.db import connect


def main():
    with TemporaryDirectory() as tmp:
        with pg.connect() as raw:
            assert pg.initialize(raw,'tcdc_ipt03_jobs')==43
        pool=PgPool(maximum=4)
        try:
            cfg=PgTestConfig('test',Path(tmp),schema='tcdc_ipt03_jobs',pool=pool)
            now=[100]
            q=Jobs(cfg.database,lambda:now[0])
            for _ in range(12):q.enqueue('foundation.noop',{})
            def consume(_):
                job=q.claim()
                if job:
                    assert q.finish(job,True)
                    assert not q.finish(job,True)
                    return job['id']
            with ThreadPoolExecutor(max_workers=4) as ex:
                ids=[x for x in ex.map(consume,range(16)) if x]
            assert len(ids)==len(set(ids))==12
            assert q.status()['done']==12
            key=q.enqueue('foundation.noop',{'synthetic':'private'})
            a=q.claim(1);now[0]+=1;b=q.claim(1)
            assert a['id']==b['id']==key and not q.finish(a,True)
            assert q.finish(b|{'attempts':999},False)
            now[0]+=4;c=q.claim(1);assert c['attempts']==3
            now[0]+=1;assert q.claim() is None and not q.finish(c,True)
            assert q.status()['dead']==1 and q.dead_summary()[0]['reason']=='attempt limit'
            assert 'private' not in str(q.dead_summary())
            actual=Jobs(cfg.database)
            for _ in range(3):actual.enqueue('foundation.noop',{})
            result=Worker(cfg,Limits(max_jobs=2,max_idle=1)).run()
            assert result['completed']==2 and actual.status()['queued']==1
            stop=Event();stop.set()
            assert Worker(cfg,stop=stop).run()['claimed']==0
            assert Worker(cfg,Limits(max_idle=1)).run()['completed']==1
            assert actual.status()['done']==15
            with connect(cfg.database) as c:
                c.execute("INSERT INTO system_metadata(key,value) VALUES('restore_quarantine','offline_only')")
            try:
                actual.claim()
            except ValueError:
                pass
            else:
                raise AssertionError('Quarantined queue admitted claim')
            assert pool.snapshot()['leased']==0
            print('PASS PostgreSQL worker fencing, competing claims, dead letters, bounded execution, stop and quarantine')
        finally:
            pool.close()
        assert pool.snapshot()['total']==0


if __name__=='__main__':
    main()
