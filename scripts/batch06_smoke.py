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
            call('health','health',200)
            credentials={'email':'smoke@example.test','password':'test-password-1234'}
            call('register','auth/register',201,'POST',credentials); token=call('login','auth/login',200,'POST',credentials)['access_token']
            b=call('business','businesses',201,'POST',{'name':'Smoke'})['id']; bp=f'businesses/{b}'
            branch=call('branch',bp+'/branches',201,'POST',{'name':'Main','timezone':'Asia/Kuwait'})['id']; p=bp+'/catalogues'
            k=call('catalogue',p,201,'POST',{'name':'Fashion','industry':'fashion'})['id']; p+='/'+k
            e=call('entry',p+'/entries',201,'POST',{'name':'Shirt','kind':'product'})['id']; ep=p+'/entries/'+e+'/details'
            rev=call('draft',p,200)['revision']; details={'variants':[{'sku':'M','options':{'Size':'M'}}]}
            rev=call('variant',ep,200,'PUT',{'expected_revision':rev,'details':details})['revision']
            call('publish',p+'/publish',200,'POST',{'expected_revision':rev}); snapshot=call('public', 'public/catalogues/'+k,200,auth=False)
            rootpath=bp+'/branches/'+branch+'/inventory'; d=call('stock create',rootpath,201,'POST',{'catalogue_id':k,'entry_id':e,'variant_sku':'M','on_hand':5,'threshold':1}); url=rootpath+'/'+d['item_id']
            call('guest denied',url,401,auth=False); hold={'request_key':'a','quantity':4,'ttl_seconds':900}; r=call('hold',url+'/reservations',200,'POST',hold)
            assert call('retry',url+'/reservations',200,'POST',hold)['id']==r['id']; call('overreservation',url+'/reservations',409,'POST',{'request_key':'b','quantity':2})
            assert call('stock read',url,200)['available']==1
            call('reconcile below held',url+'/reconcile',409,'POST',{'expected_revision':2,'on_hand':3,'reason':'count'})
            call('consume',url+'/reservations/'+r['id']+'/consume',200,'POST',{}); call('consume retry',url+'/reservations/'+r['id']+'/consume',200,'POST',{})
            d=call('remaining stock',url,200); assert d['on_hand']==1 and d['reserved']==0 and d['low_stock']
            d=call('reconcile',url+'/reconcile',200,'POST',{'expected_revision':d['revision'],'on_hand':12,'reason':'restock','schedule':[]}); assert not d['schedule_open']
            call('closed availability',url+'/reservations',409,'POST',{'request_key':'c','quantity':1}); call('audit',url+'/history',200); call('expiry sweep',url+'/expire',200,'POST',{})
            call('linked deletion denied',p+'/entries/'+e,409,'DELETE'); assert call('snapshot unchanged','public/catalogues/'+k,200,auth=False)==snapshot

        finally: server.shutdown(); thread.join()
