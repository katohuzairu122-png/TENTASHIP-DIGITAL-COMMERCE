"""Mobile-browser acceptance for B03-FINAL; use authorized loopback environments only."""
import re
import os,tempfile,threading,io,secrets
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from playwright.sync_api import sync_playwright,expect
from PIL import Image
from tcdc.config import Config

def via_more(page, name):
    # The account controls are not an always-visible bar: open More and choose the row.
    page.locator('#simple-nav').get_by_role('button', name='More', exact=True).click()
    page.get_by_role('button', name=name, exact=True).click()
from tcdc.db import migrate
from tcdc.app import create_app
class Quiet(WSGIRequestHandler):
    def log_message(self,*a):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database)
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as srv:
        thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start();base=f'http://127.0.0.1:{srv.server_port}'
        try:
            with sync_playwright() as p:
                browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);page=browser.new_page(viewport={'width':375,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
                # Verify the same parent brand, Commerce lockup and non-production label on every native static shell.
                shell=browser.new_page(viewport={'width':320,'height':850})
                try:
                    for route in ('/merchant/personal','/platform','/platform/governance','/track-request','/merchant/orders','/track-order','/merchant/finance','/track-finance'):
                        response=shell.goto(base+route,timeout=10000);assert response and response.ok,route
                        brand=shell.locator('.tcdc-brandbar')
                        expect(brand).to_have_count(1)
                        expect(brand.locator('.tcdc-brand-mark')).to_be_visible()
                        expect(brand.locator('.tcdc-brand-parent')).to_have_text('Tentaship')
                        expect(brand.locator('.tcdc-brand-product')).to_have_text('Commerce')
                        expect(brand.locator('.tcdc-brand-environment')).to_have_text('STAGING / TEST')
                        assert shell.locator('main').count()==1,route
                        assert shell.locator('h1').count()==1,route
                        shell.keyboard.press('Tab')
                        expect(shell.locator('.skip')).to_be_focused()
                        shell.keyboard.press('Enter')
                        if route in ('/platform','/platform/governance'):
                            expect(shell.locator('#workspace')).to_be_hidden()
                            expect(shell.get_by_label('Authenticator code', exact=True)).to_be_visible()
                            expect(shell.get_by_label('Password',exact=True)).to_have_attribute('type','password')
                        for width in (320,360,375,390,430,768,1024,1280,1440,1920):
                            shell.set_viewport_size({'width':width,'height':850})
                            assert shell.evaluate('document.documentElement.scrollWidth <= innerWidth'),(route,width)
                            assert brand.evaluate("(el)=>Array.from(el.querySelectorAll('.tcdc-brand-mark,.tcdc-brand-wordmark,.tcdc-brand-environment')).every(child=>{const r=child.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})"),(route,width)
                finally:
                    shell.close()
                d=dict(account_name='Synthetic seller',phone='+256000000000',business_name='Synthetic shop',legal_identity='individual',workspace='personal',operating_model='home',activity='mixed',country='UG',timezone='Africa/Kampala',request_key=secrets.token_hex(24),email='synthetic@example.test',password='password-12345');r=page.request.post(base+'/api/v1/pcom/register',data=d);assert r.status==201,r.text()
                page.goto(base+'/merchant/personal',timeout=10000)
                expect(page.get_by_role('heading',name='Start your business')).to_be_visible()
                page.get_by_label('Email address', exact=True).fill(d['email']);page.get_by_label('Password', exact=True).fill(d['password']);page.get_by_role('button',name='Sign in to existing account').click()
                expect(page.locator('#profiles')).to_be_visible();expect(page.get_by_role('heading',name='Your commerce workspace')).to_be_visible();expect(page.get_by_role('button',name='Sign out')).to_be_visible()
                page.get_by_role('button',name='Open business').first.click();page.locator('#simple-nav').get_by_role('button',name='More',exact=True).click();page.get_by_role('button',name='Locations',exact=True).click()
                expect(page.locator('#locations')).to_be_visible();expect(page.locator('#profiles')).to_be_hidden();expect(page.locator('#simple-workspace #locations')).to_be_visible()  # R03C: locations open inside the persistent business workspace
                via_more(page,'My businesses');expect(page.locator('#profiles')).to_be_visible();expect(page.locator('#locations')).to_be_hidden()
                page.get_by_role('button',name='Add another business').click();expect(page.locator('#setup')).to_be_visible();expect(page.locator('#profiles')).to_be_hidden()
                page.get_by_role('button',name='My businesses', exact=True).click();expect(page.locator('#profiles')).to_be_visible();expect(page.locator('#setup')).to_be_hidden()
                page.get_by_role('button',name='Open business').click();expect(page.get_by_text('Published catalogues',exact=True)).to_be_visible()
                expect(page.locator('#profiles')).to_be_hidden();expect(page.locator('#locations')).to_be_hidden();expect(page.locator('#session-actions')).to_be_hidden()  # account controls are summoned from More, not shown in the workspace
                page.locator('#simple-nav').get_by_role('button',name='More',exact=True).click();[expect(page.get_by_role('button',name=n,exact=True)).to_be_visible() for n in ('My businesses','Account settings','Sign out')];page.locator('#simple-nav').get_by_role('button',name='Home',exact=True).click()
                for width in (320,360,375,390,430,768,1024,1280,1440,1920):
                    page.set_viewport_size({'width':width,'height':850})
                    assert page.locator('#simple-nav').evaluate('(el)=>el.getBoundingClientRect().bottom<=innerHeight'),width
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
                page.set_viewport_size({'width':375,'height':850})
                page.get_by_role('button',name=re.compile(r'^(Catalogue|Products|Services)$')).click();expect(page.get_by_role('heading',name='My products')).to_be_visible()
                # A beginner never sees a catalogue form, revision numbers or a second product form.
                assert page.get_by_label('Catalogue name').count()==0 and 'revision' not in page.locator('#simple-view').inner_text().lower()
                expect(page.locator('#simple-view')).to_contain_text('Add your first product')
                page.get_by_role('button',name='Add product',exact=True).click()
                add=page.locator('form.product-editor');expect(add).to_be_visible();assert page.locator('.editor-advanced').is_hidden()
                add.get_by_label('Product name').fill('Synthetic shirt');add.get_by_label('Price (',exact=False).fill('12.99')
                add.get_by_role('button',name='More options').click();add.get_by_label('Currency',exact=True).select_option('USD')
                variant=add.locator('.variant-row');add.get_by_role('button',name='Add variation').click();variant=add.locator('.variant-row').first
                variant.get_by_label('SKU',exact=True).fill('blue');variant.get_by_label('Option name (e.g. Size)',exact=True).fill('Color');variant.get_by_label('Option value',exact=True).fill('Blue');variant.get_by_label('Variant price (blank: base price)',exact=True).fill('14.99')
                # Errors must be visible beside the long mobile form, not just in the top status line.
                feedback=add.locator('.quick-status');picture=add.get_by_label('Product picture')
                picture.set_input_files(dict(name='invalid.jpg',mimeType='image/jpeg',buffer=b'not a jpeg'))
                add.get_by_role('button',name='Save as draft').click()
                expect(feedback).to_contain_text('could not be decoded');expect(feedback).to_be_in_viewport()
                expect(add.get_by_label('Product name')).to_have_value('Synthetic shirt')
                picture.set_input_files(dict(name='huge.png',mimeType='image/png',buffer=b'x'*(25*1024*1024+1)))
                add.get_by_role('button',name='Save as draft').click()
                expect(feedback).to_contain_text('25 MB');expect(feedback).to_be_in_viewport()
                # A large, high-entropy phone-style JPEG is resized and compressed in the browser instead of being rejected.
                import random
                noisy=Image.frombytes('RGB',(2400,1800),random.Random(42).randbytes(2400*1800*3))
                jpg=io.BytesIO();noisy.save(jpg,format='JPEG',quality=60)
                assert len(jpg.getvalue())>512*1024
                picture.set_input_files(dict(name='phone-photo.jpg',mimeType='image/jpeg',buffer=jpg.getvalue()))
                add.get_by_role('button',name='Save as draft').click()
                expect(page.locator('#status')).to_have_text('Saved to your catalogue.')
                row=page.get_by_role('button',name='Edit product: Synthetic shirt');expect(row).to_be_visible();expect(row).to_contain_text('USD 12.99');expect(row).to_contain_text('Available')
                page.get_by_role('button',name='Actions for Synthetic shirt').click();page.get_by_role('button',name='Mark as sold out').click()
                expect(page.locator('#status')).to_contain_text('Marked as sold out');expect(page.get_by_role('button',name='Edit product: Synthetic shirt')).to_contain_text('Sold out')
                page.get_by_role('button',name='Edit product: Synthetic shirt').click()
                edit=page.locator('form.product-editor');expect(edit.get_by_label('Product name')).to_have_value('Synthetic shirt');expect(edit.get_by_label('Price (USD)')).to_have_value('12.99')
                edit.get_by_role('button',name='More options').click();expect(edit.locator('.variant-row').first.get_by_label('SKU',exact=True)).to_have_value('blue')
                expect(edit.get_by_label('Available for sale')).not_to_be_checked()
                img=io.BytesIO();Image.new('RGB',(2,2),'red').save(img,format='PNG')
                edit.get_by_label('Product picture').set_input_files(dict(name='synthetic.png',mimeType='image/png',buffer=img.getvalue()))
                edit.get_by_label('Available for sale').check();edit.get_by_role('button',name='Save as draft').click()
                expect(page.locator('#status')).to_have_text('Saved to your catalogue.');expect(page.get_by_role('button',name='Edit product: Synthetic shirt')).to_contain_text('Available')
                assert page.locator('.tcdc-brandbar').evaluate('(el)=>el.getBoundingClientRect().top===0'), 'branding stays visible during catalogue scroll'
                for width in (320,390):
                    page.set_viewport_size({'width':width,'height':850});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
                page.get_by_role('button',name='Orders',exact=True).click();expect(page.get_by_text('No orders yet.')).to_be_visible();page.get_by_role('button',name='Appointments',exact=True).click();expect(page.get_by_text('No appointment requests yet.')).to_be_visible()
                for width in (320,375,768,1280):
                    page.set_viewport_size({'width':width,'height':850});assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),width
                expect(page.locator('#simple-view')).to_have_attribute('data-module','appointments')
                page.get_by_role('button',name='Messages',exact=True).click()
                expect(page.locator('#simple-view')).to_have_attribute('data-module','quotations')
                for width in (320,390,768,1280,1920):
                    page.set_viewport_size({'width':width,'height':850});assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),width
                expect(page.locator('#simple-nav')).to_be_visible()
                assert page.locator('#simple-nav').evaluate("el=>getComputedStyle(el).flexDirection")=='column'
                page.set_viewport_size({'width':390,'height':850})
                assert page.locator('#simple-nav').evaluate("el=>getComputedStyle(el).flexDirection")=='row'
                via_more(page,'My businesses');expect(page.locator('#profiles')).to_be_visible();expect(page.locator('#simple-workspace')).to_be_hidden()
                page.get_by_role('button',name='Sign out').click();expect(page.get_by_role('heading',name='Start your business')).to_be_visible();expect(page.locator('#session-actions')).to_be_hidden();expect(page.locator('#access')).to_be_visible()
                assert not errors,errors;print('PASS B03-FINAL mobile merchant browser flow');browser.close()
        finally:srv.shutdown();thread.join()
