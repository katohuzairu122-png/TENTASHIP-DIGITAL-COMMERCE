"""Actual local HTTP smoke; synthetic data, no external services."""
import json,secrets,tempfile,threading
from pathlib import Path
from urllib.request import Request,urlopen
from urllib.error import HTTPError
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.app import create_app
from tcdc.platform import Platform
from tcdc.pcom import REVIEWS,CAPABILITIES

class Quiet(WSGIRequestHandler):
    def log_message(self,*a):pass

def run():
    with tempfile.TemporaryDirectory() as tmp:
        cfg=Config('test',Path(tmp));migrate(cfg.database)
        op=Platform(cfg).provision('Synthetic operator','operator',30)['access_token']
        with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
            th=threading.Thread(target=server.serve_forever,daemon=True);th.start();base=f'http://127.0.0.1:{server.server_port}';checks=0
            def call(label,path,status=200,method='GET',data=None,token=None,error=None):
                nonlocal checks
                h={'Authorization':'Bearer '+token} if token else {}
                raw=None if data is None else json.dumps(data).encode();h.update({'Content-Type':'application/json'} if raw is not None else {})
                try:r=urlopen(Request(base+path,data=raw,headers=h,method=method),timeout=5)
                except HTTPError as ex:r=ex
                with r:
                    result=r.read();assert r.status==status,(label,r.status,result);assert r.headers['Cache-Control']=='no-store';out=json.loads(result) if 'application/json' in r.headers['Content-Type'] else result.decode()
                    if error:assert out['error']==error,(label,out)
                checks+=1;print('PASS',label,flush=True);return out
            try:
                pw='synthetic-password-123';email='owner@example.test';prefix='/api/v1';call('register',prefix+'/auth/register',201,'POST',{'email':email,'password':pw});t=call('login',prefix+'/auth/login',200,'POST',{'email':email,'password':pw})['access_token'];b=call('create existing commercial tenant',prefix+'/businesses',201,'POST',{'name':'Sample fashion shop'},t)['id'];m=prefix+'/businesses/'+b;pp=m+'/pcom';ip=prefix+'/platform/pcom/'+b
                assert 'Participation profile' in call('merchant UI', '/merchant');assert 'Local review and capabilities' in call('merchant script','/assets/merchant.js')
                call('anonymous profile denied',pp,401,error='authentication_required');assert not call('legacy profile',pp,token=t)['enrolled'];c={'legal_identity':'individual','workspace':'personal','operating_model':'home','activity':'mixed','country':'UG','expected_revision':0};assert not any(call('enrol private',pp,200,'PUT',c,t)['local_capabilities'].values());call('merchant cannot self approve',pp,400,'PUT',{**c,'publication':True},t,'invalid_classification');call('merchant cannot use operator endpoint',ip,401,token=t,error='platform_authentication_required');assert not call('operator view',ip,token=op)['payment_enabled']
                cat=call('create catalogue',m+'/catalogues',201,'POST',{'name':'Collection'},t)['id'];k=m+'/catalogues/'+cat;e=call('create entry',k+'/entries',201,'POST',{'name':'Bag','kind':'product'},t)['id'];rev=call('draft revision',k,token=t)['revision'];call('private publish rejected',k+'/publish',409,'POST',{'expected_revision':rev},t,'pcom_publication_disabled');call('private storefront denied','/store/'+cat,404)
                d={key:True for key in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':1,'reason':'Synthetic only','orders':False,'requests':False};__import__('tests.approvals',fromlist=['a']).approve(cfg.database,b);assert call('operator synthetic review',ip,200,'PUT',d,op)['production_identity_verified'] is False;call('stale review rejected',ip,409,'PUT',d,op,'stale_revision');call('publication allowed',k+'/publish',200,'POST',{'expected_revision':rev},t);call('guest browsing','/store/'+cat);call('order mode blocked',k+'/ordering',409,'PUT',{'enabled':True},t,'pcom_orders_disabled');call('appointment mode allowed',k+'/request-modes',200,'PUT',{'kind':'appointment','enabled':True},t);call('quote mode blocked',k+'/request-modes',409,'PUT',{'kind':'quote','enabled':True},t,'pcom_requests_disabled');call('revoke publication',ip,200,'PUT',{**d,'expected_revision':2,'publication':False,'appointments':False},op);call('withdrawn storefront denied','/store/'+cat,404);call('local readiness',prefix+'/ready');print('TOTAL',checks,flush=True)
            finally:server.shutdown();th.join()
if __name__=='__main__':run()
