"""Synthetic local tests: no real cloud credentials, network, or production data."""
import copy
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest

ROOT=Path(__file__).resolve().parent.parent
spec=importlib.util.spec_from_file_location('custody',ROOT/'scripts/pilot-custody/custody.py')
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
DATA=b'fake private product image'
H=hashlib.sha256(DATA).hexdigest()
KEY='a'*64
RECEIPTS=[{'version':f'{i:04d}_fixture.sql','sha256':'b'*64} for i in range(1,48)]
SQL="""CREATE TABLE system_metadata(key TEXT,value TEXT);
INSERT INTO system_metadata VALUES ('product','TCDC');
CREATE TABLE schema_migrations(version TEXT,sha256 TEXT);
CREATE TABLE product_media_objects(id TEXT,business_id TEXT,sha256 TEXT,PRIMARY KEY(id,business_id));
CREATE TABLE product_media_r2(id TEXT,business_id TEXT,r2_key TEXT,size_bytes INTEGER,FOREIGN KEY(id,business_id) REFERENCES product_media_objects(id,business_id));
"""
SQL+='\n'.join(f"INSERT INTO schema_migrations VALUES ('{r['version']}','{r['sha256']}');" for r in RECEIPTS)
SQL+=f"\nINSERT INTO product_media_objects VALUES ('x','biz','{H}');\nINSERT INTO product_media_r2 VALUES ('x','biz','{KEY}',{len(DATA)});\n"
LIVE={'counts':{'system_metadata':1,'schema_migrations':47,'product_media_objects':1,'product_media_r2':1},'receipts':RECEIPTS}
class FakeCloud:
    def __init__(self,missing=False,drift=False):
        self.missing=missing;self.drift=drift;self.snapshots=0
    def request(self,path):
        db,name,bucket=c.RESOURCES['production']
        if path=='/d1/database/'+db:return {'result':{'uuid':db,'name':name}}
        if path=='/r2/buckets/'+bucket:return {'result':{'name':bucket}}
        raise AssertionError('unexpected endpoint')
    def snapshot(self,db):
        self.snapshots+=1
        out=copy.deepcopy(LIVE)
        if self.drift and self.snapshots>1:out['counts']['system_metadata']+=1
        return out
    def inventory(self,bucket):
        return [] if self.missing else [{'key':KEY,'etag':'fake-etag','size':len(DATA),'storage_class':'Standard'}]
    def export(self,db,path):
        path.write_text(SQL,encoding='utf-8');return 'fixture-bookmark'
    def download(self,url,path,maximum,authenticated,expected_etag):
        assert url.endswith(KEY) and authenticated and expected_etag=='fake-etag'
        path.write_bytes(DATA);return len(DATA),H

class TestCustody(unittest.TestCase):
    def setUp(self):
        self.d=tempfile.TemporaryDirectory();self.addCleanup(self.d.cleanup);self.dir=Path(self.d.name)
        self.key=self.dir/'private.key';self.key.write_bytes(b'a'*32)
        self.archive=self.dir/'backup.tcdcbk'
    def work(self,n):
        d=self.dir/n;d.mkdir();return d
    def test_capture_reopen_and_restore_with_r2_reference(self):
        result=c.capture(FakeCloud(),'production',self.key,self.archive,self.work('capture'))
        self.assertEqual(result['receipts'],47);self.assertEqual(result['objects'],1)
        self.assertEqual(result['encrypted_sha256'],c.digest(self.archive))
        self.assertNotIn(DATA,self.archive.read_bytes())
        got=c.verify_archive(self.archive,self.key,self.work('verify'),'production')
        self.assertEqual(got['media_bytes'],len(DATA))
        with self.assertRaises((ValueError,OSError)):
            c.verify_archive(self.archive,self.key,self.work('wrong-env'),'staging')
    def test_tamper_and_wrong_key_refuse_plaintext_publication(self):
        c.capture(FakeCloud(),'production',self.key,self.archive,self.work('capture'))
        wrong=self.dir/'wrong.key';wrong.write_bytes(b'b'*32)
        import subprocess
        for key,archive in [(wrong,self.archive)]:
            w=self.work('wrong-key')
            with self.assertRaises(subprocess.CalledProcessError):c.verify_archive(archive,key,w,'production')
            self.assertFalse((w/'restore.zip').exists())
        changed=self.dir/'tampered';raw=bytearray(self.archive.read_bytes());raw[len(raw)//2]^=1;changed.write_bytes(raw)
        w=self.work('tamper')
        with self.assertRaises(subprocess.CalledProcessError):c.verify_archive(changed,self.key,w,'production')
        self.assertFalse((w/'restore.zip').exists())
    def test_missing_canonical_object_and_live_drift_fail_closed(self):
        for i,api in enumerate((FakeCloud(missing=True),FakeCloud(drift=True))):
            with self.assertRaises(ValueError):c.capture(api,'production',self.key,self.archive,self.work('fail'+str(i)))
            self.assertFalse(self.archive.exists())
    def test_existing_backup_is_not_overwritten(self):
        self.archive.write_bytes(b'original')
        with self.assertRaises(FileExistsError):c.capture(FakeCloud(),'production',self.key,self.archive,self.work('duplicate'))
        self.assertEqual(self.archive.read_bytes(),b'original')
    def test_pagination_never_silently_accepts_incomplete_list(self):
        cf=c.Cloudflare('synthetic');cf.request=lambda _: {'result':[],'result_info':{'is_truncated':True}}
        with self.assertRaises(ValueError):cf.inventory('fake')
        calls=[]
        def request(path):
            calls.append(path)
            return {'result':[{'key':str(len(calls)), 'size':1,'etag':'e'}],
                    'result_info':{'is_truncated':len(calls)==1,'cursor':'next'}}
        cf.request=request;self.assertEqual(len(cf.inventory('fake')),2)
        self.assertIn('cursor=next',calls[1])
        cf.request=lambda _: {'result':[{'key':'final','size':1,'etag':'e'}]}
        self.assertEqual(len(cf.inventory('fake')),1)

if __name__=='__main__':unittest.main()
