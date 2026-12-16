import io, json, tempfile, unittest
from pathlib import Path
from wsgiref.util import setup_testing_defaults
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate, connect
from tcdc.identity import Identity, Fault
from tcdc.http_json import read_json
from tcdc.catalogue import Catalogue
from tcdc.platform import Platform

class RequestBoundaryTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        self.cfg=Config('test',Path(temp.name)); migrate(self.cfg.database)
        self.app=create_app(self.cfg)
        i=Identity(self.cfg.database); self.u=i.register('owner@example.test','password-12345','local')['id']; self.b=i.create_business(self.u,'Shop')['id']; self.token=i.login('owner@example.test','password-12345','local')['access_token']
        cat=Catalogue(self.cfg.database); self.k=cat.create(self.u,self.b,{'name':'Catalogue'})['id']; self.e=cat.entry(self.u,self.b,self.k,{'name':'Item','kind':'product'})['id']
        self.operator=Platform(self.cfg).provision('Test operator','operator',30)['access_token']
    def call(self,path,raw=b'',token=None,method='POST',length=None,content_type='application/json'):
        e={};setup_testing_defaults(e);e.update(PATH_INFO=path,REQUEST_METHOD=method,CONTENT_TYPE=content_type,CONTENT_LENGTH=str(len(raw)) if length is None else length,REMOTE_ADDR='test');e['wsgi.input']=io.BytesIO(raw)
        if token:e['HTTP_AUTHORIZATION']='Bearer '+token
        out=[];data=b''.join(self.app(e,lambda s,h:out.extend([s,dict(h)])))
        return int(out[0][:3]),out[1],json.loads(data) if data else None
    def test_duplicate_fields_never_create_account(self):
        raw=b'{"email":"first@example.test","email":"second@example.test","password":"password-12345"}'
        self.assertEqual(self.call('/api/v1/auth/register',raw)[::2],(400,{'error':'invalid_json'}))
        with connect(self.cfg.database) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM users').fetchone()[0],1)
    def test_nested_duplicate(self):
        raw=b'{"name":"Draft","ignored":{"x":1,"x":2}}'
        self.assertEqual(self.call('/api/v1/businesses/'+self.b+'/catalogues',raw,self.token)[0],400)
    def test_numeric_unicode_limits(self):
        for raw in (b'{"extra":NaN}',b'{"extra":Infinity}',b'{"extra":1e999}',b'{"extra":9223372036854775808}',b'{"extra":"\\ud800"}',b'{"extra":"\xff"}',b'{"extra":'+b'['*70+b'0'+b']'*70+b'}'):
            with self.subTest(raw=raw):self.assertEqual(self.call('/api/v1/auth/register',raw)[::2],(400,{'error':'invalid_json'}))
    def test_length_and_type(self):
        for length in ('','-1','+2','9999999999','16385','3'):
            self.assertEqual(self.call('/api/v1/auth/login',b'{}',length=length)[0],400)
        self.assertEqual(self.call('/api/v1/auth/login',b'{}',content_type='text/plain')[0],415)
    def test_all_five_decoders(self):
        bad=b'{"a":1,"a":2}'
        paths=[('/api/v1/auth/login',None),('/api/v1/businesses/'+self.b+'/catalogues',self.token),('/api/v1/platform/controls',self.operator),('/api/v1/businesses/'+self.b+'/regional',self.token),('/api/v1/businesses/'+self.b+'/catalogues/'+self.k+'/entries/'+self.e+'/images',self.token)]
        for path,token in paths:
            with self.subTest(path=path): self.assertEqual(self.call(path,bad,token)[::2],(400,{'error':'invalid_json'}))
    def test_valid_unicode_and_content_type(self):
        status,_,result=self.call('/api/v1/businesses',json.dumps({'name':'متجر Café'},ensure_ascii=False).encode(),self.token,content_type='Application/JSON; charset=utf-8');self.assertEqual(status,201);self.assertEqual(result['name'],'متجر Café')
    def test_surrogate_pair_valid(self):
        data=b'{"name":"\\ud83d\\ude00"}'
        status,_,res=self.call('/api/v1/businesses',data,self.token);self.assertEqual(status,201);self.assertEqual(res['name'],'😀')
    def test_headers_on_error(self):
        _,headers,_=self.call('/api/v1/auth/login',b'{bad');self.assertEqual(headers['Cache-Control'],'no-store');self.assertEqual(headers['X-Content-Type-Options'],'nosniff');self.assertEqual(headers['X-Frame-Options'],'DENY');self.assertIn("frame-ancestors 'none'",headers['Content-Security-Policy']);self.assertEqual(headers['Referrer-Policy'],'no-referrer')
