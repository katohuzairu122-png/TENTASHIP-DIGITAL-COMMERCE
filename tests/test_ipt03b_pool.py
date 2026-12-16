import os
import unittest
from unittest.mock import patch
from tcdc.pg_pool import PgPool, PoolUnavailable
from tcdc.pg_runtime import PgTarget, PgTestConfig
from pathlib import Path

ENV={'TCDC_ENV':'test','TCDC_PG_REHEARSAL':'1','TCDC_PG_TEST_PASSWORD':'synthetic-only'}


class PoolGuardTests(unittest.TestCase):
    def test_explicit_guard_no_driver(self):
        with patch.dict(os.environ,{},clear=True):
            with self.assertRaises(ValueError): PgPool()
        with patch.dict(os.environ,ENV|{'PGHOST':'remote.invalid'},clear=True):
            with self.assertRaises(ValueError): PgPool()

    def test_bounded_configuration(self):
        with patch.dict(os.environ,ENV,clear=True):
            for options in ({'maximum':0},{'maximum':9},{'wait_seconds':0},
                            {'idle_seconds':121},{'max_waiters':17},{'maximum':True}):
                with self.assertRaises(ValueError): PgPool(**options)
            p=PgPool()
            self.assertEqual(p.snapshot()['total'],0)
            self.assertIs(PgTestConfig('test',Path('.'),pool=p).database.pool,p)
            with self.assertRaises(ValueError): PgTarget('public',p)
            with self.assertRaises(ValueError): PgTestConfig('staging',Path('.'),pool=p)
            with patch('tcdc.pg_pool.os.getpid',return_value=-1):
                with self.assertRaises(PoolUnavailable): p.snapshot()
            p.close()
            with self.assertRaises(PoolUnavailable):
                with p.lease(): self.fail('Closed pool allowed a lease')

    def test_connect_failure_releases_reservation(self):
        with patch.dict(os.environ,ENV,clear=True):
            p=PgPool(maximum=1)
            try:
                with patch('tcdc.pg_pool.pg.connect',side_effect=OSError('synthetic detail')):
                    with self.assertRaisesRegex(PoolUnavailable,'Database connection unavailable'):
                        with p.lease(): self.fail('Unexpected lease')
                self.assertEqual(p.snapshot()['leased'],0)
                self.assertEqual(p.snapshot()['total'],0)
            finally:p.close()
