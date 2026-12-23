"""Actual PostgreSQL bounded pool and cumulative application acceptance."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from wsgiref.simple_server import make_server
from threading import Thread
from time import sleep

from tcdc import pg_rehearsal as pg
from tcdc.pg_pool import PgPool, PoolUnavailable
from tcdc.pg_runtime import PgTarget, PgTestConfig
from tcdc.db import connect
from tcdc.app import create_app
from tcdc.media_custody import MediaReplica, verify_inventory
from tcdc.release import schema_ready
from ipt02_runtime_acceptance import verify
from pcom_b07_smoke import run, Quiet


def expect_busy(fn):
    try:
        fn()
    except PoolUnavailable:
        return
    raise AssertionError('Expected bounded capacity denial')


def main():
    with TemporaryDirectory() as tmp:
        root=Path(tmp)
        with pg.connect() as raw:
            assert pg.initialize(raw,'tcdc_ipt03_pool')==40
        pool=PgPool(maximum=2, wait_seconds=1, idle_seconds=1, max_waiters=1)
        target=PgTarget('tcdc_ipt03_pool',pool)
        try:
            with connect(target) as c:
                first=c.execute('SELECT pg_backend_pid()').fetchone()[0]
                expired_context=c
            try:
                expired_context.execute('SELECT 1')
            except RuntimeError:
                pass
            else:
                raise AssertionError('Released adapter remained usable')
            with connect(target) as c:
                assert c.execute('SELECT pg_backend_pid()').fetchone()[0]==first
                c.execute('BEGIN IMMEDIATE')
                c.execute("INSERT INTO system_metadata(key,value) VALUES ('pool_rollback_probe','synthetic')")
            with connect(target) as c:
                assert c.execute("SELECT 1 FROM system_metadata WHERE key='pool_rollback_probe'").fetchone() is None
                assert c.execute('SELECT pg_backend_pid()').fetchone()[0]==first
            with pool.lease() as raw:
                raw.execute("SET application_name = 'pool_probe'")
                raw.execute("SET search_path TO pg_catalog")
            with pool.lease() as raw:
                assert raw.execute("SHOW application_name").fetchone()[0]!='pool_probe'
                assert raw.execute("SHOW search_path").fetchone()[0]!='pg_catalog'
                assert raw.execute("SHOW statement_timeout").fetchone()[0]=='30s'
            cfg=PgTestConfig('test',root,schema=target.schema,pool=pool)
            app=create_app(cfg)
            with make_server('127.0.0.1',0,app,handler_class=Quiet) as server:
                thread=Thread(target=server.serve_forever,daemon=True);thread.start()
                try:
                    with ExitStack() as stack:
                        stack.enter_context(connect(target))
                        stack.enter_context(connect(target))
                        start=monotonic()
                        expect_busy(lambda: acquire_once(target))
                        assert 0.8<=monotonic()-start<4
                        try:
                            urlopen(f'http://127.0.0.1:{server.server_port}/api/v1/ready',timeout=4)
                        except HTTPError as exc:
                            assert exc.code==503 and b'unavailable' in exc.read()
                        else:
                            raise AssertionError('Readiness accepted exhausted pool')
                        login=Request(f'http://127.0.0.1:{server.server_port}/api/v1/auth/login',
                                      data=b'{"email":"pool@example.test","password":"synthetic-password"}',
                                      headers={'Content-Type':'application/json'},method='POST')
                        try:
                            urlopen(login,timeout=4)
                        except HTTPError as exc:
                            assert exc.code==503 and exc.read()==b'{"error":"database_unavailable"}'
                        else:
                            raise AssertionError('Domain request accepted exhausted pool')
                        with ThreadPoolExecutor(max_workers=1) as executor:
                            queued=executor.submit(expect_busy,lambda: acquire_once(target))
                            deadline=monotonic()+0.7
                            while not pool.snapshot()['waiting'] and monotonic()<deadline:
                                sleep(.01)
                            assert pool.snapshot()['waiting']==1
                            start=monotonic()
                            expect_busy(lambda: acquire_once(target))
                            assert monotonic()-start<0.5
                            queued.result(timeout=3)
                        assert pool.snapshot()['peak']==2
                    assert schema_ready(target)
                finally:
                    server.shutdown();thread.join()
            # Hold the writer lock; the second pooled transaction fails within its lock deadline.
            import psycopg
            with connect(target) as c:
                c.execute('BEGIN IMMEDIATE')
                def contender():
                    start=monotonic()
                    try:
                        with connect(target) as other:
                            other.execute('BEGIN IMMEDIATE')
                    except psycopg.errors.LockNotAvailable:
                        assert 1.5<=monotonic()-start<6
                        return
                    raise AssertionError('Contending writer unexpectedly acquired lock')
                with ThreadPoolExecutor(max_workers=1) as executor:
                    executor.submit(contender).result(timeout=8)
                c.rollback()
            with connect(target) as c:
                assert c.execute('SELECT 1').fetchone()[0]==1
                try:
                    c.execute('SELECT pg_sleep(6)')
                except psycopg.errors.QueryCanceled:
                    pass
                else:
                    raise AssertionError('Statement timeout not enforced')
            assert schema_ready(target)
            # No polling: expired idle sockets are closed on the next checkout.
            import time
            before=pool.snapshot()['discarded']
            time.sleep(1.1)
            acquire_once(target)
            assert pool.snapshot()['discarded']>before
            with pool.lease() as raw:
                raw.close()
            assert schema_ready(target)
            assert pool.snapshot()['leased']==0
            # Closing while a lease is held does not revoke it, and closes on return.
            with pool.lease() as raw:
                pool.close()
                expect_busy(lambda: acquire_once(target))
                assert not raw.closed
            assert pool.snapshot()['total']==0
            print('PASS real pool reuse, rollback, reset, exhaustion, HTTP readiness, lock/query deadlines, idle eviction, broken connection and close')
        finally:
            pool.close()
        # Run all inherited application journeys and business races through the pool.
        with_pool=PgPool(maximum=4,wait_seconds=2,idle_seconds=30)
        try:
            def config(root):
                return PgTestConfig('test',root,schema='tcdc_ipt03_pool',pool=with_pool)
            def assess(cfg, *args):
                verify(cfg,*args)
                replica=MediaReplica(cfg)
                with connect(cfg.database) as c:
                    rows=c.execute('SELECT id,business_id,png,sha256 FROM product_media_objects').fetchall()
                assert rows
                for row in rows:
                    replica.read_verified(row['business_id'],row['id'],row['png'],row['sha256'])
                assert verify_inventory((r['png'],r['sha256']) for r in rows)['objects']==len(rows)
                print('PASS pooled PostgreSQL canonical media and private replica reconciliation')
            run(assess,config_factory=config,media_replica_factory=MediaReplica)
            counts=with_pool.snapshot()
            assert counts['peak']<=4 and counts['reused']>0 and counts['leased']==0
            print('PASS pooled cumulative HTTP and domain contention; aggregate pool counters:',counts)
        finally:
            with_pool.close()
        assert with_pool.snapshot()['total']==0


def acquire_once(target):
    with connect(target) as c:
        assert c.execute('SELECT 1').fetchone()[0]==1


if __name__=='__main__':
    main()
