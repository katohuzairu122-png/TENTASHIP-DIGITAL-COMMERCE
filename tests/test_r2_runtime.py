import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from tcdc.config import Config
from tcdc.media_custody import MediaReplica
from tcdc.r2_runtime import build_r2_app
from tcdc.r2_storage import R2PrivateObjects
from tcdc.storage import ObjectUnavailable
from test_r2_storage import FakeR2

class R2RuntimeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.cfg = Config('test', self.root)
        self.client = FakeR2()
        self.objects = R2PrivateObjects(self.client, 'tcdc-test-abcdefghijklmnop')
        self.data = b'\x89PNG\r\n\x1a\nsynthetic'
        self.digest = hashlib.sha256(self.data).hexdigest()
        self.business = 'a'*32
        self.media = 'b'*32

    def replica(self, workspace='c'*32):
        return MediaReplica(self.cfg,r2_objects=self.objects,workspace_id=workspace)

    def test_readthrough_restart_and_namespace(self):
        first = self.replica()
        self.assertEqual(first.read_verified(self.business,self.media,self.data,self.digest),self.data)
        second = self.replica()
        self.assertEqual(second.read_verified(self.business,self.media,self.data,self.digest),self.data)
        self.assertEqual(len(self.client.objects),1)
        self.assertNotEqual(first.key(self.business,self.media),self.replica('d'*32).key(self.business,self.media))
        self.assertNotEqual(first.key(self.business,self.media),first.key('e'*32,self.media))

    def test_corruption_never_overwritten(self):
        replica = self.replica()
        key = replica.key(self.business,self.media)
        self.client.objects[self.objects.bucket,key] = b'corrupt'
        with self.assertRaises(ObjectUnavailable):
            replica.read_verified(self.business,self.media,self.data,self.digest)
        self.assertEqual(self.client.objects[self.objects.bucket,key],b'corrupt')

    def test_invalid_canonical_bytes_never_replicated(self):
        with self.assertRaises(ObjectUnavailable):
            self.replica().read_verified(self.business,self.media,self.data,'0'*64)
        self.assertEqual(self.client.objects,{})

    def test_explicit_composition_and_protected_config(self):
        args = dict(client_factory=lambda **kw: self.client, account_id='a'*32,
                    bucket=self.objects.bucket, workspace_id='c'*32,
                    credential_file=str(self.root.parent/'isolated-r2-credentials.json'))
        with patch('tcdc.r2_runtime.read_secret_file',return_value='{"access_key_id":"aaaaaaaaaaaaaaaa","secret_access_key":"bbbbbbbbbbbbbbbb"}') as read:
            with patch('tcdc.app.create_app',return_value='app') as compose:
                self.assertEqual(build_r2_app(self.cfg,**args),'app')
                self.assertIsInstance(compose.call_args.kwargs['media_replica'],MediaReplica)
                read.assert_called_once()
        with patch('tcdc.r2_runtime.read_secret_file') as read:
            for cfg,changes in [(Config('staging',self.root),{}),(self.cfg,{'bucket':'production-media'}),(self.cfg,{'credential_file':str(self.root/'secret.json')})]:
                with self.assertRaises(ValueError):
                    build_r2_app(cfg,**(args|changes))
            read.assert_not_called()

if __name__ == '__main__':
    unittest.main()
