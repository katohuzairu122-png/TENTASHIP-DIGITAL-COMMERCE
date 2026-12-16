"""Real loopback HTTP acceptance checks using an isolated ephemeral server."""
import json, tempfile, threading, urllib.request, urllib.error
from pathlib import Path
from wsgiref.simple_server import make_server, WSGIRequestHandler
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate
class Quiet(WSGIRequestHandler):
    def log_message(self,*a): pass
with tempfile.TemporaryDirectory() as temp:
    config=Config('test',Path(temp)); migrate(config.database)
    with make_server('127.0.0.1',0,create_app(config),handler_class=Quiet) as server:
        thread=threading.Thread(target=server.serve_forever,daemon=True); thread.start(); root=f'http://127.0.0.1:{server.server_port}/api/v1/'; token=None
        def call(label,path,expected,method='GET',data=None,auth=True):
            headers={'Content-Type':'application/json'}
            if auth and token: headers['Authorization']='Bearer '+token
            req=urllib.request.Request(root+path,data=None if data is None else json.dumps(data).encode(),headers=headers,method=method)
            try: response=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as ex: response=ex
            with response: status=response.code; payload=json.loads(response.read())
            assert status==expected,(label,status,payload); print(f'{label}: {status} PASS'); return payload
        try:
            call('health','health',200); credentials={'email':'smoke@example.test','password':'test-password-1234'}; call('register','auth/register',201,'POST',credentials); token=call('login','auth/login',200,'POST',credentials)['access_token']; b=call('business','businesses',201,'POST',{'name':'Smoke'})['id']; p=f'businesses/{b}/catalogues'; k=call('catalogue',p,201,'POST',{'name':'Fashion','industry':'fashion'})['id']; p+='/'+k; e=call('entry',p+'/entries',201,'POST',{'name':'Shirt','kind':'product'})['id']; ep=p+'/entries/'+e+'/details'; rev=call('draft',p,200)['revision']; call('guest private denied',ep,401,auth=False); details={'description':'Cotton shirt','price':{'currency':'KWD','amount_minor':12000},'variants':[{'sku':'M','options':{'Size':'M'}}]}; updated=call('detail write',ep,200,'PUT',{'expected_revision':rev,'details':details}); call('stale write',ep,409,'PUT',{'expected_revision':rev,'details':details}); call('draft still private','public/catalogues/'+k,404,auth=False); call('publish',p+'/publish',200,'POST',{'expected_revision':updated['revision']}); snap=call('guest published detail','public/catalogues/'+k,200,auth=False); assert snap['entries'][0]['details']['price']['amount_minor']==12000; rev=call('current revision',p,200)['revision']; call('new draft',ep,200,'PUT',{'expected_revision':rev,'details':{'description':'Updated'}}); assert call('unchanged public snapshot','public/catalogues/'+k,200,auth=False)==snap; call('withdraw',p+'/unpublish',200,'POST',{}); call('withdrawn inaccessible','public/catalogues/'+k,404,auth=False)
        finally: server.shutdown(); thread.join()
