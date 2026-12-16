import json,tempfile,threading,urllib.request,urllib.error,secrets
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.orders import Orders
from tcdc.app import create_app
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database);i=Identity(cfg.database);u=i.register('owner@example.test','password-12345','local')['id'];b=i.create_business(u,'Synthetic')['id'];t=i.login('owner@example.test','password-12345','local')['access_token'];v=i.register('other@example.test','password-12345','other')['id'];other_b=i.create_business(v,'Other')['id'];other=i.login('other@example.test','password-12345','other')['access_token'];cat=Catalogue(cfg.database);k=cat.create(u,b,{'name':'Shop'})['id'];entry=cat.entry(u,b,k,{'name':'Synthetic shirt','kind':'product'})['id'];Products(cfg.database).replace(u,b,k,entry,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'KWD','amount_minor':2500}}});cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});orders=Orders(cfg);orders.settings(u,b,k,{'enabled':True});o=orders.submit('store',k,{'request_token':secrets.token_hex(32),'version':1,'lines':[{'entry_id':entry,'variant_sku':None,'quantity':2}]},'test')[0];checks=[]
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
        th=threading.Thread(target=server.serve_forever,daemon=True);th.start();origin=f'http://127.0.0.1:{server.server_port}'
        def check(label,path,code=200,key=None,body=None,method=None,verify=lambda x:True):
            headers={'Authorization':'Bearer '+key} if key else {};raw=None
            if body is not None:headers['Content-Type']='application/json';raw=json.dumps(body).encode()
            req=urllib.request.Request(origin+path,headers=headers,method=method or ('GET' if body is None else 'POST'),data=raw)
            try:r=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as e:r=e
            with r:raw=r.read().decode();assert r.code==code,(label,r.code,raw);assert verify(raw),(label,raw)
            checks.append(label);print('PASS',label);return json.loads(raw) if raw.startswith('{') else raw
        try:
            base='/api/v1/businesses/'+b+'/integrations';ctl='/api/v1/businesses/'+b+'/integration-controls';otherctl='/api/v1/businesses/'+other_b+'/integration-controls';pos='/api/v1/integrations/pos-sync';events='/api/v1/integrations/events'
            check('merchant integration workspace','/merchant',verify=lambda s:'data-view="integrations"' in s)
            check('merchant JS rehearsal controls','/assets/merchant.js',verify=lambda s:'Queue offline webhook' in s)
            check('anonymous rehearsal denied',ctl+'/jobs',401)
            check('cross tenant rehearsal denied',ctl+'/jobs',404,other)
            hook=check('webhook draft',base+'/drafts',key=t,body={'kind':'webhook','target':'Synthetic'})
            job=check('queue rehearsal',ctl+'/jobs',key=t,body={'draft_id':hook['id'],'event_seq':1},verify=lambda s:not json.loads(s)['external_delivery'])
            check('duplicate queue same ID',ctl+'/jobs',key=t,body={'draft_id':hook['id'],'event_seq':1},verify=lambda s:json.loads(s)['id']==job['id'])
            check('cross tenant queue rejected',otherctl+'/jobs',404,other,{'draft_id':hook['id'],'event_seq':1})
            check('simulate failed attempt',ctl+'/attempt/'+job['id'],key=t,body={'expected_revision':1,'outcome':'simulated_failure'},verify=lambda s:json.loads(s)['state']=='retry_wait')
            check('immediate retry rejected',ctl+'/attempt/'+job['id'],409,t,{'expected_revision':2,'outcome':'simulated_success'})
            check('stale attempt rejected',ctl+'/attempt/'+job['id'],409,t,{'expected_revision':1,'outcome':'simulated_success'})
            check('owner history',ctl+'/jobs',key=t,verify=lambda s:len(json.loads(s)['items'][0]['history'])==1)
            key=check('issue POS event key',base+'/keys',key=t,body={'label':'POS test','kind':'pos','scope':'events:read','ttl_seconds':3600})['access_token']
            check('POS feed',pos,key=key,verify=lambda s:json.loads(s)['items'][0]['event_id']==1)
            check('POS ack',pos,key=key,body={'event_seq':1,'expected_cursor':0},verify=lambda s:json.loads(s)['cursor']==1 and not json.loads(s)['transaction_mutation'])
            check('POS ack replay',pos,key=key,body={'event_seq':1,'expected_cursor':0})
            check('POS feed drained',pos,key=key,verify=lambda s:not json.loads(s)['items'])
            domain=check('domain draft',base+'/drafts',key=t,body={'kind':'domain','target':'shop.example.com'})
            challenge=check('domain local challenge',ctl+'/domain-challenge/'+domain['id'],key=t,body={})
            check('domain wrong evidence',ctl+'/domain-match/'+challenge['id'],409,t,{'observed_value':'wrong'})
            check('domain local match only',ctl+'/domain-match/'+challenge['id'],key=t,body={'observed_value':challenge['txt_value']},verify=lambda s:json.loads(s)['local_match'] and not json.loads(s)['dns_checked'] and not json.loads(s)['active'])
            check('domain replay denied',ctl+'/domain-match/'+challenge['id'],409,t,{'observed_value':challenge['txt_value']})
            check('inactive product contracts',ctl+'/contracts',key=t,verify=lambda s:not json.loads(s)['external_sharing_enabled'])
            from tcdc.licensing import Licensing
            l=Licensing(cfg.database);l.change(b,'issue',0,'Local','Synthetic',plan_id='growth',days=30);l.change(b,'suspend',1,'Local','Synthetic')
            check('suspended licence external feed denied',events,409,key)
            check('suspended POS checkpoint denied',pos,409,key)
            check('suspended key issue denied',base+'/keys',409,t,{'label':'Blocked','kind':'api','scope':'events:read','ttl_seconds':3600})
            check('owner history remains readable',ctl+'/jobs',key=t)
        finally:server.shutdown();th.join()
    print(f'{len(checks)} HTTP checks passed')
