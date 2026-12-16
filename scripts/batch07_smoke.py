"""Real HTTP checks using an isolated loopback server."""
import json,tempfile,threading,urllib.request,urllib.error
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
class Quiet(WSGIRequestHandler):
    def log_message(self,*args): pass
with tempfile.TemporaryDirectory() as temp:
    config=Config('test',Path(temp)); migrate(config.database); i=Identity(config.database); u=i.register('merchant@example.test','password-12345','local')['id']; token=i.login('merchant@example.test','password-12345','local')['access_token']; b=i.create_business(u,'Shop')['id']; c=Catalogue(config.database); k=c.create(u,b,{'name':'Menu'})['id']; c.entry(u,b,k,{'name':'Coffee','kind':'product'}); path=f'/api/v1/businesses/{b}/catalogues/{k}'; public='/store/'+k
    with make_server('127.0.0.1',0,create_app(config),handler_class=Quiet) as server:
        thread=threading.Thread(target=server.serve_forever,daemon=True); thread.start(); root=f'http://127.0.0.1:{server.server_port}'
        def call(label,path,code,method='GET',data=None,auth=False,contains=None):
            headers={'Content-Type':'application/json'}
            if auth: headers['Authorization']='Bearer '+token
            req=urllib.request.Request(root+path,data=None if data is None else json.dumps(data).encode(),headers=headers,method=method)
            try: res=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as ex: res=ex
            with res: s=res.code; raw=res.read().decode(); mime=res.headers['Content-Type']
            assert s==code,(label,s,raw)
            if contains: assert contains in raw
            print(f'{label}: {s} PASS'); return json.loads(raw) if mime.startswith('application/json') and raw else raw
        try:
            call('editor shell','/merchant/design',200,contains='Merchant sign-in'); call('CSS','/assets/storefront.css',200,contains='.editorial'); call('JS','/assets/editor.js',200,contains='Save' if False else 'Draft design saved'); call('guest private denied',path+'/storefront',401); call('unpublished guest denied',public,404)
            d=call('draft design',path+'/storefront',200,auth=True); r=call('initial publish',path+'/publish',200,'POST',{'expected_revision':d['revision']},True); call('default design',public,200,contains='class="grid teal"'); v=call('save design',path+'/storefront',200,'PUT',{'expected_revision':r['revision'],'design':{'brand_name':'Fresh menu','template':'menu','palette':'plum'}},True); call('old public unchanged',public,200,contains='class="grid teal"'); call('stale design denied',path+'/storefront',409,'PUT',{'expected_revision':r['revision'],'design':{}},True); call('republish',path+'/publish',200,'POST',{'expected_revision':v['revision']},True); call('new public design',public,200,contains='class="menu plum"'); call('public HEAD',public,200,'HEAD'); call('withdraw',path+'/unpublish',200,'POST',{},True); call('withdrawn guest denied',public,404)
        finally: server.shutdown(); thread.join()
