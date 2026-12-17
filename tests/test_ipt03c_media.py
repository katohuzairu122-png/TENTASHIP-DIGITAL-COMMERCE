import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tcdc.app import create_app
from tcdc.backup import snapshot, rehearse
from tcdc.config import Config
from tcdc.db import connect
from tcdc.media_custody import MediaReplica, verified_bytes, verify_inventory
from tcdc.storage import LocalPrivateObjects, ObjectUnavailable
import test_pc03 as prior


@unittest.skipUnless(os.name == 'posix' and hasattr(os,'O_NOFOLLOW'),'POSIX private replica')
class MediaReplicaTests(unittest.TestCase):
    setUp=prior.PC03.setUp
    req=prior.PC03.req
    create=prior.PC03.create
    path=prior.PC03.path
    entry=prior.PC03.entry
    publish=prior.PC03.publish
    other=prior.PC03.other
    item=prior.PC03.item
    encoded=prior.PC03.encoded
    upload=prior.PC03.upload
    raw=prior.PC03.raw

    def test_authorization_and_recovery(self):
        replica=MediaReplica(self.c)
        self.app=create_app(self.c,media_replica=replica)
        k,e=self.item()
        status,d=self.upload(k,e)
        self.assertEqual(status,201)
        key=replica.key(self.b,d['id'])
        file=replica.objects.root/key
        self.assertFalse(file.exists())
        private=f"/api/v1/businesses/{self.b}/images/{d['id']}"
        self.assertEqual(self.raw(d['url'])[0],404)
        self.assertEqual(self.raw(private)[0],401)
        t,b=self.other()
        self.assertEqual(self.raw(private,t)[0],404)
        self.assertFalse(file.exists())
        status,headers,data=self.raw(private,self.token)
        self.assertEqual(status,200)
        self.assertEqual(file.read_bytes(),data)
        self.assertEqual(file.stat().st_mode & 0o777,0o600)
        self.assertNotEqual(key,replica.key(b,d['id']))
        self.publish(k)
        self.assertEqual(self.raw(d['url'])[2],data)
        self.assertEqual(self.raw(d['url'],method='HEAD')[2],b'')
        file.unlink()  # synthetic loss injection, not a production delete API
        self.assertEqual(self.raw(d['url'])[2],data)
        self.assertEqual(file.read_bytes(),data)
        file.write_bytes(b'corrupt')
        self.assertEqual(self.raw(d['url'])[0],503)
        self.assertEqual(self.raw(d['url'])[2],b'{"error": "media_unavailable"}')
        self.req(self.path(k)+'/unpublish','POST',{})
        self.assertEqual(self.raw(d['url'])[0],404)
        with connect(self.c.database) as c:
            self.assertEqual(verify_inventory(c.execute('SELECT png,sha256 FROM product_media_objects'))['objects'],1)
        with tempfile.TemporaryDirectory() as tmp:
            src=Path(tmp)/'snapshot';dst=Path(tmp)/'restored'
            snapshot(self.c,src);rehearse(self.c,src,dst)
            with connect(dst/'rehearsal.sqlite3') as c:
                self.assertEqual(verify_inventory(c.execute('SELECT png,sha256 FROM product_media_objects'))['objects'],1)
            with self.assertRaises(ValueError):
                create_app(Config('test',dst),media_replica=replica)

    def test_immutable_and_unsafe_files(self):
        store=MediaReplica(self.c).objects
        key='a'*64
        store.put_if_absent(key,b'abc')
        store.put_if_absent(key,b'abc')
        with self.assertRaises(ObjectUnavailable):store.put_if_absent(key,b'changed')
        self.assertEqual(store.get(key),b'abc')
        with self.assertRaises(ValueError):store.get('../outside')
        with self.assertRaises(ValueError):store.put_if_absent('b'*64,b'x'*(store.MAX_BYTES+1))
        outside=self.c.root/'outside'
        outside.write_bytes(b'not media')
        (store.root/('c'*64)).symlink_to(outside)
        with self.assertRaises(ObjectUnavailable):store.get('c'*64)
        with self.assertRaises(ObjectUnavailable):store.put_if_absent('c'*64,b'abc')
        self.assertEqual(outside.read_bytes(),b'not media')
        os.link(store.root/key,store.root/('d'*64))
        with self.assertRaises(ObjectUnavailable):store.get(key)
        with self.assertRaises(ValueError):MediaReplica(Config('staging',self.c.root))
        with self.assertRaises(ValueError):create_app(Config('test',self.c.root/'other'),media_replica=MediaReplica(self.c))

    def test_database_digest_fail_closed_even_without_replica(self):
        k,e=self.item()
        _,d=self.upload(k,e)
        with connect(self.c.database) as c:
            c.execute('DROP TRIGGER product_media_immutable')  # isolated corruption injection
            c.execute('UPDATE product_media_objects SET sha256=? WHERE id=?',('0'*64,d['id']))
        self.publish(k)
        self.assertEqual(self.raw(d['url'])[0],503)
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError,'media integrity'):
                snapshot(self.c,Path(tmp)/'bad')


class MediaIntegrityTests(unittest.TestCase):
    def test_digest_and_format(self):
        payload=b'\x89PNG\r\n\x1a\nsynthetic'
        digest=hashlib.sha256(payload).hexdigest()
        self.assertEqual(verified_bytes(payload,digest),payload)
        self.assertEqual(verify_inventory([(payload,digest)]),{'objects':1,'bytes':len(payload)})
        for raw,sha in [(payload,'0'*64),(b'bad',hashlib.sha256(b'bad').hexdigest()),(None,digest)]:
            with self.assertRaises(ObjectUnavailable):verified_bytes(raw,sha)
