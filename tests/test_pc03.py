import base64,io,json,unittest
from unittest.mock import patch
from wsgiref.util import setup_testing_defaults
from PIL import Image,PngImagePlugin
import test_catalogue as base
from tcdc.identity import Identity
from tcdc.db import connect
from tcdc.qr import QR
from tcdc.inventory import Inventory

class PC03(unittest.TestCase):
    setUp=base.CatalogueTests.setUp
    req=base.CatalogueTests.req
    create=base.CatalogueTests.create
    path=base.CatalogueTests.path
    entry=base.CatalogueTests.entry
    publish=base.CatalogueTests.publish
    public=base.CatalogueTests.public
    other=base.CatalogueTests.other
    def item(self):
        k=self.create();e=self.entry(k)[1]['id'];return k,e
    def encoded(self,fmt='PNG',size=(24,16)):
        buf=io.BytesIO();im=Image.new('RGB',size,'red');info=PngImagePlugin.PngInfo();info.add_text('private','remove me');im.save(buf,format=fmt,**({'pnginfo':info} if fmt=='PNG' else {}));return base64.b64encode(buf.getvalue()).decode()
    def upload(self,k,e,**kw):
        return self.req(self.path(k)+'/entries/'+e+'/images','POST',{'expected_revision':self.req(self.path(k))[1]['revision'],'alt':'Example <shirt>','base64':self.encoded(),**kw})
    def raw(self,path,token=None,method='GET'):
        env={};setup_testing_defaults(env);env.update(PATH_INFO=path,REQUEST_METHOD=method)
        if token:env['HTTP_AUTHORIZATION']='Bearer '+token
        out=[];raw=b''.join(self.app(env,lambda s,h:out.extend([s,dict(h)])));return int(out[0].split()[0]),out[1],raw
    def test_private_until_publish(self):
        k,e=self.item();s,d=self.upload(k,e);self.assertEqual(s,201,d);self.assertEqual(self.raw(d['url'])[0],404);p=f'/api/v1/businesses/{self.b}/images/{d["id"]}';self.assertEqual(self.raw(p)[0],401);s,h,raw=self.raw(p,self.token);self.assertEqual(s,200);self.assertEqual(h['Content-Type'],'image/png');self.assertNotIn(b'remove me',raw);self.publish(k);self.assertEqual(self.raw(d['url'])[0],200);self.assertIn(b"img-src 'self'",self.raw('/store/'+k)[1]['Content-Security-Policy'].encode());self.assertEqual(self.raw(d['url'],method='HEAD')[2],b'');self.req(self.path(k)+'/unpublish','POST',{});self.assertEqual(self.raw(d['url'])[0],404)
    def test_snapshot_and_republish(self):
        k,e=self.item();_,d=self.upload(k,e);self.publish(k);self.assertEqual(self.req(self.path(k)+'/entries/'+e+'/details','PUT',{'expected_revision':self.req(self.path(k))[1]['revision'],'details':{}})[0],200);self.assertEqual(self.raw(d['url'])[0],200);self.publish(k);self.assertEqual(self.raw(d['url'])[0],404)
    def test_bad_upload_and_revision(self):
        k,e=self.item();self.assertEqual(self.upload(k,e,base64='not base64')[0],400);self.assertEqual(self.upload(k,e,base64=base64.b64encode(b'<svg/>').decode())[0],400);self.assertEqual(self.upload(k,e,expected_revision=1)[0],409);self.assertEqual(self.upload(k,e,alt='')[0],400);self.assertEqual(self.upload(k,e,base64=self.encoded(size=(2100,2100)))[0],400)
        with connect(self.c.database) as c:self.assertEqual(c.execute('SELECT count(*) FROM product_media_objects').fetchone()[0],0)
    def test_tenant_and_entry_binding(self):
        k,e=self.item();_,d=self.upload(k,e);t,b=self.other();self.assertEqual(self.raw(f'/api/v1/businesses/{self.b}/images/{d["id"]}',t)[0],404);other=self.entry(k,name='Other')[1]['id'];self.assertEqual(self.req(self.path(k)+'/entries/'+other+'/details','PUT',{'expected_revision':self.req(self.path(k))[1]['revision'],'details':{'media':[{'kind':'image','url':d['url'],'alt':'Not mine'}]}})[0],400)
    def test_qr_and_commerce_render(self):
        k,e=self.item();_,d=self.upload(k,e,base64=self.encoded('JPEG'));self.publish(k);q=QR(self.c.database).create(self.user,self.b,{'catalogue_id':k,'kind':'product','label':'Item','target_id':e})['id'];
        for route in ['/store/'+k,'/q/'+q,'/commerce/q/'+q]:
            s,h,raw=self.raw(route);self.assertEqual(s,200);self.assertIn(d['url'].encode(),raw);self.assertIn(b'Example &lt;shirt&gt;',raw)
    def test_revision_checked_edit(self):
        k,e=self.item();rev=self.req(self.path(k))[1]['revision'];self.assertEqual(self.req(self.path(k),'PATCH',{'name':'New','expected_revision':rev})[0],200);self.assertEqual(self.req(self.path(k)+'/entries/'+e,'PATCH',{'name':'Stale','expected_revision':rev})[0],409)
    def test_bounded_branch_sweep(self):
        k,e=self.item();ident=Identity(self.c.database);inv=Inventory(self.c.database);a=ident.create_branch(self.user,self.b,'Main','UTC')['id'];b=ident.create_branch(self.user,self.b,'Other','UTC')['id'];i=inv.create(self.user,self.b,a,{'catalogue_id':k,'entry_id':e,'on_hand':10})['item_id'];inv.create(self.user,self.b,b,{'catalogue_id':k,'entry_id':e,'on_hand':10});
        with patch('tcdc.inventory.now',return_value=100):
            for branch,key in [(a,'a'),(a,'b'),(b,'a')]:inv.reserve(self.user,self.b,branch,i,{'request_key':key,'quantity':1,'ttl_seconds':5})
        with patch('tcdc.inventory.now',return_value=106):
            path=f'businesses/{self.b}/branches/{a}/inventory/sweep';self.assertEqual(self.req(path,'POST',{'limit':1})[1],{'expired':1,'more':True,'stock_records_updated':1});self.assertEqual(self.req(path,'POST',{'limit':1})[1]['expired'],1);self.assertEqual(self.req(path,'POST',{})[1]['expired'],0);self.assertEqual(inv.read(self.user,self.b,a,i)['on_hand'],10)
        with connect(self.c.database) as c:self.assertEqual(c.execute("SELECT count(*) FROM inventory_reservations WHERE branch_id=? AND state='held'",(b,)).fetchone()[0],1)
    def test_image_in_database_backup(self):
        from tcdc.backup import snapshot,rehearse
        from pathlib import Path
        import tempfile
        k,e=self.item();_,d=self.upload(k,e);self.publish(k)
        with tempfile.TemporaryDirectory() as temp:
            src=Path(temp)/'snapshot';dst=Path(temp)/'restored';snapshot(self.c,src);rehearse(self.c,src,dst)
            with connect(dst/'rehearsal.sqlite3') as c:
                r=c.execute('SELECT png,sha256 FROM product_media_objects WHERE id=?',(d['id'],)).fetchone();self.assertEqual(bytes(r['png']),self.raw(d['url'])[2]);self.assertEqual(c.execute('SELECT count(*) FROM sessions').fetchone()[0],0)
