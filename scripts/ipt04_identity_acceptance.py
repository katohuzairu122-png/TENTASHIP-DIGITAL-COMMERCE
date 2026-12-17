"""Negative identity and lifecycle acceptance on the existing disposable pooled schema."""
from pathlib import Path
from tempfile import TemporaryDirectory
from concurrent.futures import ThreadPoolExecutor
from tcdc.pg_pool import PgPool
from tcdc.pg_runtime import PgTestConfig
from tcdc.identity import Identity,Fault
from tcdc.identity_security import IdentitySecurity
from tcdc.global_ops import authenticated
from tcdc.db import connect
from tcdc.platform import Platform


def main():
    with TemporaryDirectory() as tmp:
        pool=PgPool(maximum=2)
        try:
            cfg=PgTestConfig('test',Path(tmp),schema='tcdc_ipt03_pool',pool=pool)
            i=Identity(cfg.database);s=IdentitySecurity(cfg.database)
            email='ipt04-boundary@example.test';password='synthetic-password-123'
            u=i.register(email,password,'ipt04')['id'];t=i.login(email,password,'ipt04')['access_token']
            with connect(cfg.database) as c:
                assert authenticated(c,t)==u
                try:authenticated(c,'\ud800'*43)
                except Fault as ex:assert ex.code=='authentication_required'
                else:raise AssertionError('Malformed session accepted')
            s.confirm(s.issue_local(email,'verify')['challenge'],'verify','ipt04')
            key=s.issue_local(email,'recover')['challenge']
            def reset(n):
                try:s.confirm(key,'recover','ipt04','replacement-password-'+str(n));return 'ok'
                except Fault as ex:return ex.code
            with ThreadPoolExecutor(2) as ex:assert sorted(ex.map(reset,[1,2]))==['invalid_challenge','ok']
            try:i.authenticate(t)
            except Fault as ex:assert ex.code=='authentication_required'
            else:raise AssertionError('Recovery did not revoke session')
            p=Platform(cfg)
            admin=p.provision('Synthetic audit','auditor',1)
            assert p.read(admin['access_token'],'overview')['actor']['role']=='auditor'
            try:p.read('tcdc_admin_'+'\ud800'*43,'overview')
            except Fault as ex:assert ex.code=='platform_authentication_required'
            else:raise AssertionError('Malformed platform credential accepted')
            assert pool.snapshot()['leased']==0
            print('PASS pooled PostgreSQL session boundary, recovery race and credential separation')
        finally:pool.close()


if __name__=='__main__':main()
