"""Local guest appointment notification browser acceptance; requires authorized Chromium."""
import os,tempfile,threading
from datetime import datetime,timedelta
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from playwright.sync_api import sync_playwright,expect
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.app import create_app
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.pcom import PCOM,REVIEWS,CAPABILITIES
from tcdc.platform import Platform
from tcdc.pcom_storefront import PersonalStorefront
from tcdc.requests import Requests
from tcdc.pcom_services import Services
class Quiet(WSGIRequestHandler):
    def log_message(self,*a):pass
with tempfile.TemporaryDirectory() as root:
    cfg=Config('test',Path(root));migrate(cfg.database);i=Identity(cfg.database);u=i.register('synthetic@example.test','password-12345','test')['id'];t=i.login('synthetic@example.test','password-12345','test')['access_token'];b=i.create_business(u,'Synthetic studio')['id'];p=PCOM(cfg);p.merchant(t,b,dict(legal_identity='individual',workspace='personal',operating_model='mobile',activity='services',country='UG',expected_revision=0));cat=Catalogue(cfg.database);k=cat.create(u,b,{'name':'Synthetic services'})['id'];e=cat.entry(u,b,k,{'name':'Sample nail service','kind':'service'})['id'];op=Platform(cfg).provision('Synthetic operator','operator',30)['access_token'];__import__('tests.approvals',fromlist=['approve']).approve(cfg.database,b);p.institutional(op,b,{x:True for x in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':1,'reason':'Synthetic'});cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});PersonalStorefront(cfg).merchant(t,b,{'catalogue_id':k,'alias':'sample-studio','expected_revision':0});branch=i.create_branch(u,b,'Synthetic location','UTC')['id'];req=Requests(cfg);req.settings(u,b,k,{'kind':'appointment','enabled':True});r=req.resources(u,b,{'catalogue_id':k,'branch_id':branch,'kind':'appointment','label':'Synthetic technician'})['id'];Services(cfg).configure(t,b,r,{'entry_id':e,'timezone':'Africa/Kampala','mode':'hybrid','duration':30,'buffer_before':5,'buffer_after':10,'windows':[{'day':d,'start_minute':0,'end_minute':1440} for d in range(7)],'closed_dates':[],'expected_revision':0})
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as srv:
        thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start();base=f'http://127.0.0.1:{srv.server_port}'
        try:
            with sync_playwright() as pw:
                browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);page=browser.new_page(viewport={'width':375,'height':850},timezone_id='UTC');page.on('dialog',lambda d:d.accept());errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(base+'/shop/'+b,timeout=10000);page.get_by_role('link',name='Request a service appointment').click();expect(page.locator('#booking-rule')).to_contain_text('Africa/Kampala');start=datetime.utcnow().replace(second=0,microsecond=0)+timedelta(hours=3);page.locator('#start').fill(start.isoformat(timespec='minutes'));page.locator('#end').fill((start+timedelta(minutes=30)).isoformat(timespec='minutes'));page.get_by_role('button',name='Submit request').click();expect(page.locator('#submission')).to_contain_text('Request submitted');rid=page.locator('#reference').input_value();req.merchant(u,b,rid,{'action':'confirm','expected_revision':1});page.get_by_role('button',name='Check status').click();expect(page.locator('#status')).to_contain_text('confirmed');expect(page.locator('#alerts')).to_contain_text('confirmed');assert not errors,errors
                for width in (320,375,768,1280):
                    page.set_viewport_size({'width':width,'height':850});assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),width
                browser.close();print('PASS B07 guest mobile booking alerts and tracking')
        finally:srv.shutdown();thread.join()
