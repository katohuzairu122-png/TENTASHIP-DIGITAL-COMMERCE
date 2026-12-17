import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from tcdc.config import Config
from tcdc.environment import pg_secret, read_secret_file, validate_settings
from tcdc.pg_pool import PgPool, PoolUnavailable
from tcdc.pg_rehearsal import connect
from tcdc.staging import initialize, checked_config, MARKER
import json
import shutil

BASE={'TCDC_ENV':'test','TCDC_PG_REHEARSAL':'1'}
ENV=BASE|{'TCDC_PG_TEST_PASSWORD':'synthetic-only'}


class EnvironmentTests(unittest.TestCase):
    def test_ambient_overrides_rejected_before_driver(self):
        for key in ('PGPORT','PGPASSFILE','PGSSLMODE','PGREQUIREAUTH','PGOPTIONS','PGHOST',
                    'DATABASE_URL','DIRECT_URL','GUNICORN_CMD_ARGS','TCDC_PRODUCTION_ENABLED'):
            with self.subTest(key=key),patch.dict(os.environ,ENV|{key:'anything'},clear=True):
                with self.assertRaises(ValueError):connect()

    def test_single_source_and_redaction(self):
        for env in (BASE,ENV|{'TCDC_PG_TEST_PASSWORD_FILE':'/nonexistent'},
                    BASE|{'TCDC_PG_TEST_PASSWORD':'  '},BASE|{'TCDC_PG_TEST_PASSWORD':'private\nvalue'}):
            with patch.dict(os.environ,env,clear=True):
                with self.assertRaises(ValueError) as err:pg_secret()
                self.assertNotIn('private',str(err.exception))
        with patch.dict(os.environ,ENV,clear=True):
            self.assertEqual(pg_secret(),'synthetic-only')
            pool=PgPool()
            try:
                self.assertNotIn('synthetic-only',repr(pool.snapshot()))
                os.environ['TCDC_PG_TEST_PASSWORD']='changed-synthetic'
                with self.assertRaises(PoolUnavailable):
                    with pool.lease():self.fail('Changed credential admitted')
                self.assertTrue(pool.snapshot()['closed'])
            finally:pool.close()

    def test_config_namespace_and_unsafe_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            with patch.dict(os.environ,{'TCDC_ENV':'development','TCDC_DATA_DIR':tmp},clear=True):
                self.assertEqual(Config.load().root,root/'development')
            with patch.dict(os.environ,{'TCDC_ENV':'staging','TCDC_PG_TEST_PASSWORD':'synthetic'},clear=True):
                with self.assertRaises(ValueError):Config.load()
            if os.name=='posix':
                (root/'actual').mkdir()
                (root/'alias').symlink_to(root/'actual',target_is_directory=True)
                with patch.dict(os.environ,{'TCDC_ENV':'test','TCDC_DATA_DIR':str(root/'alias')},clear=True):
                    with self.assertRaises(ValueError):Config.load()

    def test_workspace_database_substitution(self):
        with tempfile.TemporaryDirectory() as tmp:
            first=Path(tmp)/'first';second=Path(tmp)/'second'
            initialize(first);initialize(second)
            shutil.copyfile(second/'tcdc.sqlite3',first/'tcdc.sqlite3')
            with self.assertRaisesRegex(ValueError,'identity mismatch'):checked_config(first)
            marker=json.loads((second/MARKER).read_text());marker['schema']=1
            (second/MARKER).write_text(json.dumps(marker))
            with self.assertRaises(ValueError):checked_config(second)

    @unittest.skipUnless(os.name=='posix' and hasattr(os,'O_NOFOLLOW'),'POSIX secret files')
    def test_file_source_permissions_and_links(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);p=root/'database.secret'
            p.write_text('synthetic-file-only\n',encoding='utf-8');p.chmod(0o600)
            with patch.dict(os.environ,BASE|{'TCDC_PG_TEST_PASSWORD_FILE':str(p)},clear=True):
                self.assertEqual(pg_secret(),'synthetic-file-only')
                with patch.dict(os.environ,{'TCDC_DATA_DIR':str(root)}):
                    with self.assertRaises(ValueError):pg_secret()
                p.chmod(0o644)
                with self.assertRaises(ValueError):pg_secret()
                p.chmod(0o600)
                alias=root/'alias';alias.symlink_to(p)
                os.environ['TCDC_PG_TEST_PASSWORD_FILE']=str(alias)
                with self.assertRaises(ValueError):pg_secret()
                alias.unlink();os.link(p,alias)
                os.environ['TCDC_PG_TEST_PASSWORD_FILE']=str(p)
                with self.assertRaises(ValueError):pg_secret()
                alias.unlink()
                p.write_bytes(b'x'*1027)
                with self.assertRaises(ValueError):pg_secret()
                p.write_text('synthetic-file-only')
                root.chmod(0o755)
                with self.assertRaises(ValueError):pg_secret()
                root.chmod(0o700)
                os.environ['TCDC_PG_TEST_PASSWORD_FILE']='database.secret'
                with self.assertRaises(ValueError):pg_secret()
