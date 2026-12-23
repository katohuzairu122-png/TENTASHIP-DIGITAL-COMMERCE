"""Loopback-only HTTP acceptance of synthetic PCOM onboarding."""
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
        cfg=Config('test',Path(tmp));migrate(cfg.database);op=Platform(cfg).provision('Synthetic','operator',30)['access_token']
        with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
            th=threading.Thread(target=server.serve_forever,daemon=True);th.start();base=f'http://127.0.0.1:{server.server_port}';checks=0
            def call(label,path,status=200,method='GET',data=None,token=None,error=None):
                nonlocal checks
                h={'Authorization':'Bearer '+token} if token else {};raw=None if data is None else json.dumps(data).encode();h.update({'Content-Type':'application/json'} if raw is not None else {})
                try:r=urlopen(Request(base+path,data=raw,headers=h,method=method),timeout=5)
                except HTTPError as ex:r=ex
                with r:
                    raw=r.read();assert r.status==status,(label,r.status,raw);assert r.headers['Cache-Control']=='no-store';out=json.loads(raw) if 'application/json' in r.headers['Content-Type'] else raw.decode()
                    if error:assert out['error']==error,(label,out)
                checks+=1;print('PASS',label,flush=True);return out
            try:
                p='/api/v1';pw='synthetic-password-123';email='owner@example.test';d=dict(account_name='Synthetic seller',phone='+256000000000',business_name='Clothing',legal_identity='individual',workspace='personal',operating_model='home',activity='products',country='UG',timezone='Africa/Kampala',request_key=secrets.token_hex(24));assert 'Start your business' in call('onboarding screen','/merchant/personal');assert 'pcom/profiles' in call('onboarding script','/assets/pcom-identity.js');call('anonymous profile list denied',p+'/pcom/profiles',401,error='authentication_required');call('invalid phone',p+'/pcom/register',400,'POST',d|{'email':email,'password':pw,'phone':'invalid'},error='invalid_phone');r=call('atomic account and profile creation',p+'/pcom/register',201,'POST',d|{'email':email,'password':pw});b=r['profile']['id'];assert not any(r['profile']['participation']['local_capabilities'].values());assert not r['contact_verified'];call('duplicate signup denied',p+'/pcom/register',409,'POST',d|{'email':email,'password':pw},error='account_unavailable');t=call('existing identity login',p+'/auth/login',200,'POST',{'email':email,'password':pw})['access_token'];assert call('own declared contact',p+'/pcom/account',token=t)['phone']==d['phone'];m=p+'/businesses/'+b;loc=m+'/pcom/locations';assert len(call('one default location',loc,token=t)['items'])==1;assert len(call('initial commercial profile list',p+'/pcom/profiles',token=t)['items'])==1;call('legacy creation bypass denied',p+'/businesses',409,'POST',{'name':'Bypass'},t,'pcom_onboarding_required');call('legacy branch bypass denied',m+'/branches',409,'POST',{'name':'Private label','timezone':'UTC'},t,'pcom_location_required');l=call('private collection location',loc,201,'POST',{'kind':'collection_point','private_label':'Synthetic private label','timezone':'Africa/Kampala'},t);assert not l['pickup_enabled'];assert not l['public_address'];call('address payload denied',loc,400,'POST',{'kind':'collection_point','private_label':'Private','timezone':'UTC','address':'not accepted'},t,'invalid_location');assert 'Synthetic private label' not in str(call('generic branch listing',m+'/branches',token=t));d2=d|{'business_name':'Nail services','activity':'services','operating_model':'mobile','request_key':secrets.token_hex(24)};other=call('additional profile',p+'/pcom/profiles',201,'POST',d2,t);assert other['id']!=b;assert call('idempotent replay',p+'/pcom/profiles',200,'POST',d2,t)['id']==other['id'];call('different payload replay denied',p+'/pcom/profiles',409,'POST',d2|{'business_name':'Changed'},t,'request_key_conflict');assert len(call('two managed commercial tenants',p+'/pcom/profiles',token=t)['items'])==2;call('create unrelated local user',p+'/auth/register',201,'POST',{'email':'other@example.test','password':pw});v=call('unrelated login',p+'/auth/login',200,'POST',{'email':'other@example.test','password':pw})['access_token'];call('cross-tenant private location denied',loc,404,token=v,error='not_found');assert call('unrelated profile list empty',p+'/pcom/profiles',token=v)['items']==[];cat=call('prepare private catalogue',m+'/catalogues',201,'POST',{'name':'Clothes'},t)['id'];k=m+'/catalogues/'+cat;call('prepare entry',k+'/entries',201,'POST',{'name':'Bag','kind':'product'},t);rev=call('draft revision',k,token=t)['revision'];call('private publication denied',k+'/publish',409,'POST',{'expected_revision':rev},t,'pcom_publication_disabled');call('private storefront denied','/store/'+cat,404);__import__('tests.approvals',fromlist=['a']).approve(cfg.database,b);call('synthetic operator review',p+'/platform/pcom/'+b,200,'PUT',{key:True for key in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':1,'reason':'Synthetic'},op);call('local publication',k+'/publish',200,'POST',{'expected_revision':rev},t);pub=call('public storefront','/store/'+cat);assert 'Synthetic private label' not in pub and d['phone'] not in pub;call('appointment mode','/api/v1/businesses/'+b+'/catalogues/'+cat+'/request-modes',200,'PUT',{'kind':'appointment','enabled':True},t);q=call('branch QR',m+'/qr',201,'POST',{'catalogue_id':cat,'kind':'branch','branch_id':l['id'],'label':'Local location'},t);assert 'Synthetic private label' not in str(call('public QR','/q/'+q['id']));call('readiness',p+'/ready');print('TOTAL',checks,flush=True)
            finally:server.shutdown();th.join()
if __name__=='__main__':run()
