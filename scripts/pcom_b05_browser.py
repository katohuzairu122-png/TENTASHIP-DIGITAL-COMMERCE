"""B05 real browser acceptance; synthetic loopback only. Requires authorized Chromium."""
import os,tempfile,threading
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from playwright.sync_api import sync_playwright,expect
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.app import create_app
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.pcom import PCOM,REVIEWS,CAPABILITIES
from tcdc.platform import Platform
from tcdc.pcom_storefront import PersonalStorefront
from tcdc.pcom_checkout import Checkout
from tcdc.orders import Orders
class Quiet(WSGIRequestHandler):
    def log_message(self,*a):pass
with tempfile.TemporaryDirectory() as root:
    cfg=Config('test',Path(root));migrate(cfg.database);i=Identity(cfg.database);u=i.register('synthetic@example.test','password-12345','test')['id'];t=i.login('synthetic@example.test','password-12345','test')['access_token'];b=i.create_business(u,'Synthetic shop')['id'];p=PCOM(cfg);p.merchant(t,b,dict(legal_identity='individual',workspace='personal',operating_model='home',activity='products',country='UG',expected_revision=0));cat=Catalogue(cfg.database);k=cat.create(u,b,{'name':'Synthetic catalogue'})['id'];e=cat.entry(u,b,k,{'name':'Sample bag','kind':'product'})['id'];Products(cfg.database).replace(u,b,k,e,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':45000}}});op=Platform(cfg).provision('Synthetic operator','operator',30)['access_token'];__import__('tests.approvals',fromlist=['approve']).approve(cfg.database,b);p.institutional(op,b,{x:True for x in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':1,'reason':'Synthetic'});cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});PersonalStorefront(cfg).merchant(t,b,{'catalogue_id':k,'alias':'sample-shop','expected_revision':0});Orders(cfg).settings(u,b,k,{'enabled':True});Checkout(cfg).configure(t,b,{'collection':True,'delivery':True,'expected_revision':0})
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as srv:
        thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start();base=f'http://127.0.0.1:{srv.server_port}'
        try:
            with sync_playwright() as pw:
                browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);page=browser.new_page(viewport={'width':375,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(base+'/shop/'+b,timeout=10000);page.get_by_role('link',name='Guest checkout').click();page.get_by_role('button',name='Add to basket').click();page.get_by_label('Fulfilment and payment').select_option('delivery');page.get_by_role('button',name='Prepare guest checkout estimate').click();expect(page.locator('#estimate-result')).to_contain_text('UGX 45000');page.get_by_label('Customer name').fill('Synthetic guest');page.get_by_label('Contact phone (international format)').fill('+256700000001');page.get_by_label('Delivery destination (leave blank for collection)').fill('Synthetic destination');page.get_by_role('button',name='Submit order request').click();expect(page.locator('#order-status')).to_contain_text('Please tick the box to agree to the total shown');page.get_by_label('I agree to the displayed local amount, selected payment and fulfilment method.').check();page.get_by_role('button',name='Submit order request').click();expect(page.locator('#order-status')).to_contain_text('Waiting for the business to confirm');expect(page.locator('#tracking-key')).to_contain_text('Private tracking key');page.reload();expect(page.locator('#order-status')).to_contain_text('Waiting for the business to confirm');page.get_by_role('button',name='Cancel submitted request').click();expect(page.locator('#order-status')).to_contain_text('Cancelled');assert not errors,errors
                for width in (320,375,768,1280):
                    page.set_viewport_size({'width':width,'height':850});assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),width
                browser.close();print('PASS B05 guest mobile checkout and private tracking')
        finally:srv.shutdown();thread.join()
