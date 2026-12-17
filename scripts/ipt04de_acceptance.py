"""Disposable PostgreSQL encrypted MFA acceptance and concurrent replay race."""
import base64
import secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from tcdc.pg_pool import PgPool
from tcdc.pg_runtime import PgTestConfig
from tcdc.institutional_identity import InstitutionalIdentity
from tcdc.institutional_mfa import InstitutionalMFA
from tcdc.identity import Fault,digest
from tcdc.db import connect
from tcdc.totp import code_at
from tcdc.platform import Platform


def main():
    with TemporaryDirectory() as root:
        pool=PgPool(maximum=2)
        try:
            cfg=PgTestConfig('test',Path(root),schema='tcdc_ipt03_pool',pool=pool)
            i=InstitutionalIdentity(cfg);key=secrets.token_bytes(32);s=InstitutionalMFA(cfg,key)
            email='mfa@example.test';password='synthetic-password-123'
            d=i.issue(email,'Synthetic MFA','audit_reviewer');i.confirm(d['enrollment'],password,'ipt04de')
            with patch('tcdc.institutional_mfa.now',return_value=1800000000) as clock:
                g=s.authorize(d['id']);out=s.start(email,password,g['authorization'],'ipt04de')
                seed=base64.b32decode(out['seed_base32'])
                s.confirm(email,password,out['confirmation'],code_at(seed,60000000),'ipt04de')
                clock.return_value+=60
                code=code_at(seed,60000002)
                def login(_):
                    try:return s.login(email,password,code,'ipt04de')
                    except Fault as e:return e.code
                with ThreadPoolExecutor(2) as ex:results=list(ex.map(login,[1,2]))
                assert results.count('invalid_credentials')==1
                token=next(x['access_token'] for x in results if isinstance(x,dict))
                assert s.status(token)['mfa_authenticated'] and not s.status(token)['platform_authority']
                with connect(cfg.database) as c:
                    r=c.execute('SELECT encrypted_seed,last_counter FROM institutional_mfa_factors WHERE account_id=?',(d['id'],)).fetchone()
                    assert seed not in bytes(r[0]) and r[1]==60000002
                    assert c.execute('SELECT token_hash FROM institutional_sessions WHERE account_id=?',(d['id'],)).fetchone()[0]==digest(token)
                try:InstitutionalMFA(cfg,secrets.token_bytes(32)).status(token)
                except Fault as e:assert e.code=='institutional_unavailable'
                else:raise AssertionError('Wrong custody key accepted')
                try:Platform(cfg).read(token,'overview')
                except Fault as e:assert e.code=='platform_authentication_required'
                else:raise AssertionError('Self-scoped session acquired platform authority')
                i.disable(d['id'],2)
                try:s.status(token)
                except Fault as e:assert e.code=='authentication_required'
                else:raise AssertionError('Disabled account retained access')
            assert pool.snapshot()['leased']==0
            print('PASS pooled PostgreSQL MFA encryption, atomic replay race, isolated session, disable')
        finally:pool.close()


if __name__=='__main__':main()
