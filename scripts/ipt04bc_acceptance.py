"""Actual named institutional enrollment race, audit and no-authority on pooled PG."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from tcdc.pg_pool import PgPool
from tcdc.pg_runtime import PgTestConfig
from tcdc.institutional_identity import InstitutionalIdentity
from tcdc.identity import Identity,Fault,password_matches
from tcdc.platform import Platform
from tcdc.db import connect


def main():
    with TemporaryDirectory() as root:
        pool=PgPool(maximum=2)
        try:
            cfg=PgTestConfig('test',Path(root),schema='tcdc_ipt03_pool',pool=pool)
            s=InstitutionalIdentity(cfg);d=s.issue('named@example.test','Synthetic reviewer','privacy_reviewer')
            def task(n):
                try:return s.confirm(d['enrollment'],'synthetic-password-'+str(n),'ipt04bc')
                except Fault as e:return e.code
            with ThreadPoolExecutor(2) as ex:results=list(ex.map(task,[1,2]))
            assert results.count('invalid_enrollment')==1
            result=next(x for x in results if isinstance(x,dict))
            assert result['state']=='pending_mfa' and not result['access_enabled'] and 'access_token' not in result
            with connect(cfg.database) as c:
                row=c.execute('SELECT password_hash,enrollment_hash FROM institutional_accounts WHERE id=?',(d['id'],)).fetchone()
                assert row[1] is None and any(password_matches('synthetic-password-'+str(n),row[0]) for n in (1,2))
                assert c.execute('SELECT COUNT(*) FROM institutional_identity_events WHERE account_id=?',(d['id'],)).fetchone()[0]==2
            try:Platform(cfg).read(d['enrollment'],'overview')
            except Fault as e:assert e.code=='platform_authentication_required'
            else:raise AssertionError('Enrollment granted platform authority')
            assert s.disable(d['id'],2)['state']=='disabled'
            assert pool.snapshot()['leased']==0
            print('PASS PostgreSQL named identity single-use enrollment, audit, disable and no authority')
        finally:pool.close()


if __name__=='__main__':main()
