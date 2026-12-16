"""Real loopback HTTP, synthetic data and in-memory image only."""
import base64,io,json,tempfile,threading,urllib.request,urllib.error
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from PIL import Image
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.qr import QR
from tcdc.app import create_app
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database);ident=Identity(cfg.database);u=ident.register('owner@example.test','synthetic-password-123','local')['id'];t=ident.login('owner@example.test','synthetic-password-123','local')['access_token'];b=ident.create_business(u,'Synthetic shop')['id'];branch=ident.create_branch(u,b,'Main','UTC')['id'];cat=Catalogue(cfg.database);k=cat.create(u,b,{'name':'Synthetic catalogue'})['id'];e=cat.entry(u,b,k,{'name':'Sample product','kind':'product'})['id'];q=QR(cfg.database).create(u,b,{'catalogue_id':k,'kind':'product','label':'Sample QR','target_id':e})['id'];buf=io.BytesIO();Image.new('RGB',(32,24),'blue').save(buf,format='PNG');encoded=base64.b64encode(buf.getvalue()).decode();checks=[]
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
        th=threading.Thread(target=server.serve_forever,daemon=True);th.start();origin=f'http://127.0.0.1:{server.server_port}'
        def check(label,path,code=200,key=None,body=None,method=None,verify=lambda x,h:True):
            headers={'Authorization':'Bearer '+key} if key else {};raw=None
            if body is not None:headers['Content-Type']='application/json';raw=json.dumps(body).encode()
            req=urllib.request.Request(origin+path,headers=headers,method=method or ('GET' if body is None else 'POST'),data=raw)
            try:r=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as e:r=e
            with r:
                raw=r.read();assert r.code==code,(label,r.code,raw);assert verify(raw,r.headers),label;assert r.headers['Cache-Control']=='no-store'
            checks.append(label);print('PASS',label);return json.loads(raw) if raw.startswith(b'{') else raw
        try:
            root=f'/api/v1/businesses/{b}';p=root+'/catalogues/'+k;upload=p+'/entries/'+e+'/images';data={'expected_revision':cat.detail(u,b,k)['revision'],'alt':'Sample & product','base64':encoded};check('merchant image workspace','/merchant/images',verify=lambda x,h:b'Attach image to draft' in x);check('image script','/assets/images.js',verify=lambda x,h:b'arrayBuffer' in x);check('anonymous upload denied',upload,401,body=data);check('invalid raster rejected',upload,400,t,{**data,'base64':'PHN2Zy8+'});d=check('valid PNG upload',upload,201,t,data);check('stale revision denied',upload,409,t,data);check('draft image inaccessible',d['url'],404);check('private image retrieval',root+'/images/'+d['id'],key=t,verify=lambda x,h:x.startswith(b'\x89PNG') and h['Content-Type']=='image/png');check('private image anonymous denied',root+'/images/'+d['id'],401);check('publish image',p+'/publish',key=t,body={'expected_revision':d['revision']});check('published image available',d['url'],verify=lambda x,h:x.startswith(b'\x89PNG'));check('public storefront markup','/store/'+k,verify=lambda x,h:d['url'].encode() in x and b'Sample &amp; product' in x);check('product QR markup','/q/'+q,verify=lambda x,h:d['url'].encode() in x);check('commerce QR markup','/commerce/q/'+q,verify=lambda x,h:d['url'].encode() in x);check('branch sweep',root+'/branches/'+branch+'/inventory/sweep',key=t,body={'limit':100},verify=lambda x,h:json.loads(x)['expired']==0);check('withdraw catalogue',p+'/unpublish',key=t,body={});check('withdrawn image inaccessible',d['url'],404)
        finally:server.shutdown();th.join()
    print(f'{len(checks)} HTTP checks passed')
