import json,os,subprocess,sys,tempfile,unittest
from pathlib import Path
from tcdc.config import Config
from tcdc.staging import initialize,status,MARKER
from tcdc.release_gate import disposition
from tcdc.db import connect

class FinalReleaseTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup);self.root=Path(t.name);self.cfg=Config('staging',self.root/'staging')
    def command(self,*args,environment='staging'):
        return subprocess.run([sys.executable,'-m',*args],env=dict(os.environ,TCDC_ENV=environment,TCDC_DATA_DIR=str(self.root),TCDC_HOST='127.0.0.1',TCDC_PORT='8080'),capture_output=True,text=True,timeout=5)
    def test_generic_staging_commands_do_not_create_db(self):
        for action in ('serve','migrate','worker-once','enqueue-demo'):
            p=self.command('tcdc',action);self.assertNotEqual(p.returncode,0);self.assertIn('staging',p.stderr);self.assertFalse(self.cfg.root.exists())
    def test_direct_server_entrypoint_blocked(self):
        p=self.command('tcdc.app');self.assertNotEqual(p.returncode,0);self.assertFalse(self.cfg.database.exists())
    def test_existing_staging_not_mutated_by_generic_commands(self):
        initialize(self.cfg.root);before=self.cfg.database.read_bytes()
        for action in ('migrate','worker-once','enqueue-demo','serve'):
            self.assertNotEqual(self.command('tcdc',action).returncode,0)
        self.assertEqual(self.cfg.database.read_bytes(),before)
    def test_hardlinked_marker_rejected(self):
        initialize(self.cfg.root);(self.root/'alias.json').hardlink_to(self.cfg.root/MARKER)
        with self.assertRaises(ValueError):status(self.cfg.root)
    def test_local_readiness_never_release_authority(self):
        self.assertFalse(disposition(self.cfg)['local_schema_ready']);initialize(self.cfg.root);d=disposition(self.cfg);self.assertTrue(d['local_schema_ready']);self.assertEqual(d['decision'],'NO_GO');self.assertFalse(d['release_ready']);self.assertFalse(d['owner_authorized']);self.assertEqual(len(d['gates']),13);self.assertEqual(len(d['owner_decisions']),8);self.assertTrue(all(g['status']=='open' for g in d['gates']))
    def test_production_gate_cli_exits_nonzero(self):
        initialize(self.cfg.root);p=self.command('tcdc.release_gate','--require-production-ready');self.assertEqual(p.returncode,2);self.assertFalse(json.loads(p.stdout)['release_ready']);self.assertTrue(json.loads(p.stdout)['local_schema_ready'])
    def test_production_config_still_blocked(self):
        p=self.command('tcdc','serve',environment='production');self.assertNotEqual(p.returncode,0);self.assertFalse((self.root/'production').exists())
    def test_stale_manifest_no_go(self):
        initialize(self.cfg.root)
        with connect(self.cfg.database) as c:c.execute("DELETE FROM schema_migrations WHERE version=(SELECT MAX(version) FROM schema_migrations)")
        d=disposition(self.cfg);self.assertFalse(d['local_schema_ready']);self.assertFalse(d['release_ready']);self.assertEqual(d['decision'],'NO_GO')
