"""Real loopback HTTP checks for PC-02; only temporary synthetic accounts."""
import json,tempfile,threading,urllib.request,urllib.error
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.identity_security import IdentitySecurity
from tcdc.app import create_app
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database);i=Identity(cfg.database);s=IdentitySecurity(cfg.database);p='synthetic-password-123';u=i.register('owner@example.test',p,'owner')['id'];b=i.create_business(u,'Synthetic')['id'];branch=i.create_branch(u,b,'Main','UTC')['id'];t=i.login('owner@example.test',p,'owner')['access_token'];v=i.register('staff@example.test',p,'staff')['id'];staff=i.login('staff@example.test',p,'staff')['access_token'];checks=[]
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
        th=threading.Thread(target=server.serve_forever,daemon=True);th.start();origin=f'http://127.0.0.1:{server.server_port}'
        def check(label,path,code=200,key=None,body=None,method=None,verify=lambda x:True):
            headers={'Authorization':'Bearer '+key} if key else {};raw=None
            if body is not None:headers['Content-Type']='application/json';raw=json.dumps(body).encode()
            req=urllib.request.Request(origin+path,headers=headers,method=method or ('GET' if body is None else 'POST'),data=raw)
            try:r=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as e:r=e
            with r:raw=r.read().decode();assert r.code==code,(label,r.code);assert verify(raw),label;assert r.headers['Cache-Control']=='no-store'
            checks.append(label);print('PASS',label);return json.loads(raw) if raw.startswith('{') else raw
        try:
            a='/api/v1/auth';inv='/api/v1/businesses/'+b+'/invitations';d={'email':'staff@example.test','role':'staff','branch_id':branch}
            check('account security page','/account-security',verify=lambda x:'Local synthetic' in x);check('account security JS','/assets/account-security.js',verify=lambda x:'invitations/preview' in x);check('anonymous security denied',a+'/security',401);check('unverified owner invitation denied',inv,403,t,d)
            k=s.issue_local('owner@example.test','verify')['challenge'];check('confirm owner local challenge',a+'/verification/confirm',body={'challenge':k});check('replay rejected',a+'/verification/confirm',400,body={'challenge':k});check('no production verification claim',a+'/security',key=t,verify=lambda x:json.loads(x)['production_email_verified'] is False)
            r=check('create staff invite',inv,key=t,body=d);secret=r['invitation'];check('no invite secret in listing',inv,key=t,verify=lambda x:secret not in x and 'token_hash' not in x);check('other member cannot list',inv,404,staff);check('unverified recipient denied',a+'/invitations/accept',403,staff,{'invitation':secret});k=s.issue_local('staff@example.test','verify')['challenge'];check('confirm recipient challenge',a+'/verification/confirm',body={'challenge':k});check('invitation preview',a+'/invitations/preview',key=staff,body={'invitation':secret},verify=lambda x:json.loads(x)['branch_name']=='Main');check('accept invitation',a+'/invitations/accept',key=staff,body={'invitation':secret});check('acceptance replay denied',a+'/invitations/accept',404,staff,{'invitation':secret});check('staff sees assigned branch','/api/v1/businesses/'+b+'/branches',key=staff,verify=lambda x:json.loads(x)['items'][0]['id']==branch);new=check('rotate session',a+'/sessions/rotate',key=staff,body={})['access_token'];check('old session denied',a+'/security',401,staff);check('new session works',a+'/security',key=new)
            k=s.issue_local('staff@example.test','recover')['challenge'];check('password reset',a+'/recovery/confirm',body={'challenge':k,'password':'new-synthetic-password-123'});check('rotated session revoked on reset',a+'/security',401,new);check('old password denied',a+'/login',401,body={'email':'staff@example.test','password':p});new=check('new password works',a+'/login',body={'email':'staff@example.test','password':'new-synthetic-password-123'})['access_token'];check('revoke all',a+'/sessions/revoke-all',key=new,body={});check('all sessions denied',a+'/security',401,new)
        finally:server.shutdown();th.join()
    print(f'{len(checks)} HTTP checks passed')
