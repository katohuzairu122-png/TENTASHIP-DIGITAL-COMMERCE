"""R03F acceptance: independent catalogue cards (synthetic data, loopback only)."""
import os,re,tempfile,threading,secrets
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from playwright.sync_api import sync_playwright,expect
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.app import create_app
class Quiet(WSGIRequestHandler):
    def log_message(self,*a):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database)
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as srv:
        threading.Thread(target=srv.serve_forever,daemon=True).start();base=f'http://127.0.0.1:{srv.server_port}'
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
            for width in (375,1280):
                page=browser.new_page(viewport={'width':width,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
                d=dict(account_name='Synthetic seller',phone='+256000000000',business_name='Synthetic shop',legal_identity='individual',workspace='personal',operating_model='home',activity='products',country='UG',timezone='Africa/Kampala',request_key=secrets.token_hex(24),email=f'cards{width}@example.test',password='password-12345')
                r=page.request.post(base+'/api/v1/pcom/register',data=d);assert r.status==201,r.text();biz=r.json()['profile']['id']
                tok=page.request.post(base+'/api/v1/auth/login',data={'email':d['email'],'password':d['password']}).json()['access_token']
                H={'Authorization':'Bearer '+tok}
                for n in ('Wholesale','Retail'):
                    c=page.request.post(base+f'/api/v1/businesses/{biz}/catalogues',data={'name':n},headers=H);assert c.status==201,c.text()
                page.goto(base+'/merchant/personal',timeout=10000)
                page.get_by_label('Email address',exact=True).fill(d['email']);page.get_by_label('Password',exact=True).fill(d['password']);page.get_by_role('button',name='Sign in to existing account').click()
                page.get_by_role('button',name='Open business').first.click()
                page.locator('#simple-nav').get_by_role('button',name=re.compile(r'^(Catalogue|Products|Services)$')).click()
                # R03F: no dropdown, one independent card per catalogue
                expect(page.get_by_role('heading',name='Your catalogues')).to_be_visible()
                expect(page.locator('.catalogue-card')).to_have_count(2)
                assert page.locator('select[aria-label="Catalogue"]').count()==0,'catalogue dropdown must be gone'
                card=page.locator('.catalogue-card',has_text='Wholesale')
                for label in ('View catalogue','Add product','Manage'):expect(card.get_by_role('button',name=label)).to_be_visible()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),'cards fit the viewport'
                # rename inside catalogue management
                card.get_by_role('button',name='Manage').click()
                card.get_by_label('Catalogue name').fill('Wholesale prices');card.get_by_role('button',name='Save name').click()
                expect(page.locator('.catalogue-card',has_text='Wholesale prices')).to_have_count(1)
                # view one catalogue, then return to all catalogues
                page.locator('.catalogue-card',has_text='Retail').get_by_role('button',name='View catalogue').click()
                expect(page.get_by_role('heading',name='My products')).to_be_visible()
                page.get_by_role('button',name='All catalogues').click()
                expect(page.locator('.catalogue-card')).to_have_count(2)
                # add product goes straight to the product form of that catalogue
                page.locator('.catalogue-card',has_text='Retail').get_by_role('button',name='Add product').click()
                expect(page.get_by_role('heading',name='My products')).to_have_count(0)
                page.get_by_role('button',name='All catalogues').click() if page.get_by_role('button',name='All catalogues').count() else None
                # archive needs an explicit second confirmation
                if page.locator('.catalogue-card').count()==0:
                    page.locator('#simple-nav').get_by_role('button',name=re.compile(r'^(Catalogue|Products|Services)$')).click()
                    page.get_by_role('button',name='All catalogues').click()
                rc=page.locator('.catalogue-card',has_text='Retail')
                rc.get_by_role('button',name='Manage').click();rc.get_by_role('button',name='Archive catalogue').click()
                expect(page.locator('.catalogue-card',has_text='Retail')).to_have_count(1)
                page.locator('.catalogue-card',has_text='Retail').get_by_role('button',name='Confirm: archive this catalogue (cannot be undone)').click()
                expect(page.locator('.catalogue-card',has_text='Retail')).to_have_count(0)
                assert page.locator('.catalogue-card').count()==1
                assert not errors,errors
                print('PASS R03F cards at',width,'px');page.close()
            browser.close()
