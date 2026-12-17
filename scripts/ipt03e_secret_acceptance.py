"""Real PostgreSQL file credential and invalidated pool acceptance; synthetic CI only."""
import os
from pathlib import Path
from tcdc.pg_pool import PgPool, PoolUnavailable
from tcdc.pg_rehearsal import connect
from tcdc.environment import PG_FILE, pg_secret


def main():
    file=Path(os.environ[PG_FILE])
    original=pg_secret()
    with connect() as raw:
        assert raw.execute('SELECT 1').fetchone()[0]==1
    pool=PgPool(maximum=1)
    try:
        with pool.lease() as raw:
            assert raw.execute('SELECT 1').fetchone()[0]==1
        assert pool.snapshot()['idle']==1
        file.write_text(original+'-changed')
        try:
            with pool.lease():
                raise AssertionError('Stale credential accepted')
        except PoolUnavailable:
            pass
        assert pool.snapshot()['closed'] and pool.snapshot()['total']==0
    finally:
        pool.close()
        file.write_text(original)
    print('PASS real private file authentication and pool invalidation without credential disclosure')


if __name__=='__main__':
    main()
