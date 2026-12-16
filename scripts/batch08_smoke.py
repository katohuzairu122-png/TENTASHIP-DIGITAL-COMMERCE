"""Loopback HTTP and independent QR decoding (optional cv2/cairosvg test deps)."""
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
with tempfile.TemporaryDirectory() as temp, make_server('127.0.0.1',0,lambda e,s:[],handler_class=Quiet) as server:
    cfg=Config('test',Path(temp),port=server.server_port); migrate(cfg.database); server.set_app(create_app(cfg)); i=Identity(cfg.database); u=i.register('owner@sample.test','password-12345','local')['id']; token=i.login('owner@sample.test','password-12345','local')['access_token']; b=i.create_business(u,'Shop')['id']; branch=i.create_branch(u,b,'Main','UTC')['id']; c=Catalogue(cfg.database); k=c.create(u,b,{'name':'Menu'})['id']; item=c.entry(u,b,k,{'name':'Coffee','kind':'product'})['id']; c.entry(u,b,k,{'name':'Tea','kind':'product'}); root=f'http://127.0.0.1:{server.server_port}'; base=f'/api/v1/businesses/{b}/qr'; thread=threading.Thread(target=server.serve_forever,daemon=True); thread.start()
    def call(label,path,expected,method='GET',data=None,auth=False):
        headers={'Content-Type':'application/json','Host':'untrusted.example'}
        if auth: headers['Authorization']='Bearer '+token
        req=urllib.request.Request(root+path,data=None if data is None else json.dumps(data).encode(),headers=headers,method=method)
        try: res=urllib.request.urlopen(req,timeout=5)
        except urllib.error.HTTPError as ex: res=ex
        with res: status=res.code; raw=res.read(); mime=res.headers['Content-Type']
        assert status==expected,(label,status,raw); print(f'{label}: {status} PASS'); return json.loads(raw) if mime.startswith('application/json') and raw else raw
    try:
        call('private unauthenticated',base,401)
        q=call('create table QR',base,201,'POST',{'catalogue_id':k,'kind':'table','branch_id':branch,'label':'Table 7'},True)['id']; p='/q/'+q
        call('draft denied',p,404); c.publish(u,b,k,{'expected_revision':c.detail(u,b,k)['revision']}); assert b'Table 7' in call('table context',p,200)
        call('HEAD not counted',p,200,'HEAD'); assert call('aggregate analytics',base+'/'+q+'/analytics',200,auth=True)['total']==1
        raw=call('SVG download',base+'/'+q+'/svg',200,auth=True)
        import cv2,cairosvg,numpy as np
        png=cairosvg.svg2png(bytestring=raw,output_width=740,output_height=740,background_color='white'); img=cv2.imdecode(np.frombuffer(png,np.uint8),cv2.IMREAD_GRAYSCALE); decoded,_,_=cv2.QRCodeDetector().detectAndDecode(img); assert decoded==root+p,(decoded,root+p); print('Independent SVG raster/decode: PASS (configured origin, not Host header)')
        product=call('product QR',base,201,'POST',{'catalogue_id':k,'kind':'product','target_id':item,'label':'Coffee'},True)['id']; raw=call('product scope','/q/'+product,200); assert b'Coffee' in raw and b'>Tea<' not in raw
        call('disable',base+'/'+q,200,'PATCH',{'status':'disabled','expected_revision':1},True); call('disabled denied',p,404); call('reactivate',base+'/'+q,200,'PATCH',{'status':'active','expected_revision':2},True); call('same URL active',p,200); call('retire',base+'/'+q,200,'PATCH',{'status':'retired','expected_revision':3},True); call('retired denied',p,404); call('retired cannot reactivate',base+'/'+q,409,'PATCH',{'status':'active','expected_revision':4},True); c.withdraw(u,b,k); call('withdrawn product denied','/q/'+product,404)
    finally: server.shutdown(); thread.join()
