import io
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
from tcdc.r2_storage import R2PrivateObjects
from tcdc.storage import ObjectUnavailable

class ProviderError(Exception):
    def __init__(self, status, code):
        self.response = {'ResponseMetadata': {'HTTPStatusCode': status}, 'Error': {'Code': code}}

class FakeR2:
    def __init__(self):
        self.objects = {}
        self.lock = Lock()
    def put_object(self, *, Bucket, Key, Body, IfNoneMatch, ContentType):
        assert IfNoneMatch == '*'
        with self.lock:
            if (Bucket, Key) in self.objects:
                raise ProviderError(412, 'PreconditionFailed')
            self.objects[Bucket, Key] = Body
    def get_object(self, *, Bucket, Key):
        with self.lock:
            if (Bucket, Key) not in self.objects:
                raise ProviderError(404, 'NoSuchKey')
            data = self.objects[Bucket, Key]
        return {'Body': io.BytesIO(data), 'ContentLength': len(data)}

class R2StorageTests(unittest.TestCase):
    def setUp(self):
        self.client = FakeR2()
        self.store = R2PrivateObjects(self.client, 'synthetic-media')
        self.key = 'a'*64
    def test_missing(self):
        with self.assertRaises(KeyError):
            self.store.get(self.key)
    def test_immutable_and_idempotent(self):
        self.store.put_if_absent(self.key, b'one')
        self.store.put_if_absent(self.key, b'one')
        with self.assertRaises(ObjectUnavailable):
            self.store.put_if_absent(self.key, b'two')
        self.assertEqual(self.store.get(self.key), b'one')
    def test_concurrent_writers(self):
        def write(data):
            try:
                self.store.put_if_absent(self.key, data)
                return data
            except ObjectUnavailable:
                return None
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(write, [b'one', b'two']))
        self.assertEqual(results.count(None), 1)
        self.assertEqual(self.store.get(self.key), next(x for x in results if x is not None))
    def test_invalid_inputs(self):
        for key in ('../private', 'A'*64, '', None):
            with self.assertRaises(ValueError):
                self.store.get(key)
        for data in (b'', b'x'*524289, 'text'):
            with self.assertRaises(ValueError):
                self.store.put_if_absent(self.key, data)
    def test_oversize_read(self):
        self.client.objects['synthetic-media', self.key] = b'x'*524289
        with self.assertRaises(ObjectUnavailable):
            self.store.get(self.key)
    def test_provider_denial_is_not_missing(self):
        def denied(**kwargs):
            raise ProviderError(403, 'AccessDenied')
        self.client.get_object = denied
        with self.assertRaises(ObjectUnavailable):
            self.store.get(self.key)
    def test_bucket_isolation(self):
        self.store.put_if_absent(self.key, b'one')
        with self.assertRaises(KeyError):
            R2PrivateObjects(self.client, 'other-media').get(self.key)

if __name__ == '__main__':
    unittest.main()
