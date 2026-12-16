import json,tempfile,threading,urllib.request,urllib.error
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.platform import Platform
from tcdc.app import create_app
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database);i=Identity(cfg.database);u=i.register('owner@test.example','password-12345','test')['id'];b=i.create_business(u,'Synthetic shop')['id'];merchant=i.login('owner@test.example','password-12345','test')['access_token'];p=Platform(cfg);op=p.provision('Operator','operator',60);a=p.provision('Auditor','auditor',60)['access_token'];key=op['access_token'];checks=[];prefix='/api/v1/platform/'
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
        t=threading.Thread(target=server.serve_forever,daemon=True);t.start();origin=f'http://127.0.0.1:{server.server_port}'
        def check(label,path,code=200,token=None,body=None,verify=lambda x:True):
            headers={'Authorization':'Bearer '+token} if token else {};raw=None
            if body is not None:headers['Content-Type']='application/json';raw=json.dumps(body).encode()
            req=urllib.request.Request(origin+path,headers=headers,method='GET' if body is None else 'POST',data=raw)
            try:r=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as e:r=e
            with r:raw=r.read().decode();assert r.code==code,(label,r.code,raw);assert verify(raw),(label,raw)
            checks.append(label);print('PASS',label);return raw
        try:
            check('console shell','/platform',verify=lambda s:'Institutional control console' in s);check('console JS','/assets/platform.js',verify=lambda s:'localStorage' not in s);check('anonymous denied',prefix+'overview',401);check('merchant denied',prefix+'overview',401,merchant);check('operator overview',prefix+'overview',token=key,verify=lambda s:json.loads(s)['provider_costs'] is None);check('auditor reads',prefix+'businesses',token=a,verify=lambda s:json.loads(s)['items'][0]['id']==b)
            ctrl={'expected_revision':0,'orders_paused':True,'requests_paused':False,'reason':'Synthetic test'};check('auditor write denied',prefix+'controls',403,a,ctrl);check('operator pause',prefix+'controls',token=key,body=ctrl);check('revision conflict',prefix+'controls',409,key,ctrl);check('read controls',prefix+'controls',token=a,verify=lambda s:json.loads(s)['orders_paused']==1);check('business governance',prefix+'businesses/'+b,token=key,body={'state':'paused','expected_revision':0,'reason':'Synthetic review'});check('business state',prefix+'businesses',token=a,verify=lambda s:json.loads(s)['items'][0]['governance_state']=='paused');inc=json.loads(check('open incident',prefix+'incidents',token=key,body={'title':'Synthetic outage','severity':'medium','reason':'Test'}));check('resolve incident',prefix+'incidents/'+inc['id'],token=key,body={'expected_revision':1,'reason':'Resolved'});check('audit events',prefix+'audit',token=a,verify=lambda s:json.loads(s)['items'][0]['action']=='incident.resolve');check('merchant API remains separate','/api/v1/businesses',401,key);p.revoke(op['id']);check('revoked key denied',prefix+'overview',401,key);print(f'{len(checks)}/{len(checks)} real HTTP checks passed')
        finally:server.shutdown();t.join()
