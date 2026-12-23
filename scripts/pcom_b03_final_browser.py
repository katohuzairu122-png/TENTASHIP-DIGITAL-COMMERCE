"""Mobile-browser acceptance for B03-FINAL; use authorized loopback environments only."""
import os,tempfile,threading,io,secrets
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from playwright.sync_api import sync_playwright,expect
from PIL import Image
from tcdc.config import Config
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
                            expect(shell.get_by_label('Authenticator code')).to_be_visible()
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
                page.get_by_label('Email',exact=True).fill(d['email']);page.get_by_label('Password (at least 12 characters)').fill(d['password']);page.get_by_role('button',name='Sign in to existing account').click()
                expect(page.locator('#profiles')).to_be_visible();expect(page.get_by_role('heading',name='Your commerce workspace')).to_be_visible();expect(page.get_by_role('button',name='Sign out')).to_be_visible()
                page.get_by_role('button',name='Manage operational locations').click()
                expect(page.locator('#locations')).to_be_visible();expect(page.locator('#profiles')).to_be_hidden();expect(page.locator('#simple-workspace')).to_be_hidden()
                page.get_by_role('button',name='Back to profiles').click();expect(page.locator('#profiles')).to_be_visible();expect(page.locator('#locations')).to_be_hidden()
                page.get_by_role('button',name='Add another commercial profile').click();expect(page.locator('#setup')).to_be_visible();expect(page.locator('#profiles')).to_be_hidden()
                page.get_by_role('button',name='Back to profiles').click();expect(page.locator('#profiles')).to_be_visible();expect(page.locator('#setup')).to_be_hidden()
                page.get_by_role('button',name='Open business').click();expect(page.get_by_text('Published catalogues',exact=True)).to_be_visible()
                expect(page.locator('#profiles')).to_be_hidden();expect(page.locator('#locations')).to_be_hidden();expect(page.get_by_role('button',name='Back to profiles')).to_be_visible()
                for width in (320,360,375,390,430,768,1024,1280,1440,1920):
                    page.set_viewport_size({'width':width,'height':850})
                    assert page.locator('#simple-nav').evaluate('(el)=>el.getBoundingClientRect().bottom<=innerHeight'),width
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
                page.set_viewport_size({'width':375,'height':850})
                page.get_by_role('button',name='Catalogue',exact=True).click();page.get_by_label('Catalogue name').fill('Synthetic catalogue');page.get_by_role('button',name='Save create catalogue',exact=True).click();expect(page.locator('#simple-view')).to_contain_text('Draft revision')
                add=page.locator('form').filter(has=page.get_by_role('heading',name='Add product or service',exact=True));add.get_by_label('Name',exact=True).fill('Synthetic shirt');add.get_by_role('button',name='Save add product or service').click();expect(page.get_by_role('heading',name='Synthetic shirt')).to_be_visible();page.get_by_role('button',name='Edit details: Synthetic shirt').click()
                price=page.locator('form').filter(has=page.get_by_role('heading',name='Description and price',exact=True));price.get_by_label('Currency',exact=True).select_option('USD');price.get_by_label('Price in currency units (blank: price on request)',exact=True).fill('12.99');page.evaluate("()=>{document.getElementById('status').textContent='';}")
                # Saving re-renders the whole view and re-enables submits only after the status line is written; clear it first, then wait for that write so the next form's input is not typed into a form that is about to be replaced.
                price.get_by_role('button',name='Save description and price').click();expect(page.locator('#status')).to_have_text('Saved.');expect(price.get_by_label('Price in currency units (blank: price on request)',exact=True)).to_have_value('12.99')
                variant=page.locator('form').filter(has=page.get_by_role('heading',name='Add variation',exact=True));variant.get_by_label('SKU',exact=True).fill('blue');variant.get_by_label('Option name (e.g. Size)',exact=True).fill('Color');variant.get_by_label('Option value',exact=True).fill('Blue');variant.get_by_label('Variant price (blank: base price)',exact=True).fill('14.99');variant.get_by_role('button',name='Save add variation').click();expect(page.get_by_text('blue · Color: Blue',exact=True)).to_be_visible()
                photo=page.locator('form').filter(has=page.get_by_role('heading',name='Attach product or service photo',exact=True))
                photo_input=photo.get_by_label('Photo (PNG/JPEG, max 512 KiB)',exact=True)
                feedback=photo.locator('.photo-feedback')
                # Errors must be visible beside the long mobile form, not just in the top status line.
                photo.get_by_role('button',name='Save attach product or service photo').click()
                expect(feedback).to_contain_text('Enter a photo description')
                expect(feedback).to_be_in_viewport()
                photo.get_by_label('Photo description').fill('Synthetic photo')
                photo.get_by_role('button',name='Save attach product or service photo').click()
                expect(feedback).to_contain_text('Choose a PNG or JPEG photo first')
                expect(feedback).to_be_in_viewport()
                photo_input.set_input_files(dict(name='oversize.jpg',mimeType='image/jpeg',buffer=b'x'*(512*1024+1)))
                photo.get_by_role('button',name='Save attach product or service photo').click()
                expect(feedback).to_contain_text('512 KiB')
                expect(feedback).to_be_in_viewport()
                expect(photo.get_by_label('Photo description')).to_have_value('Synthetic photo')
                photo_input.set_input_files(dict(name='invalid.jpg',mimeType='image/jpeg',buffer=b'not a jpeg'))
                photo.get_by_role('button',name='Save attach product or service photo').click()
                expect(feedback).to_contain_text('could not be decoded')
                expect(feedback).to_be_in_viewport()
                img=io.BytesIO();Image.new('RGB',(2,2),'red').save(img,format='PNG')
                photo_input.set_input_files(dict(name='synthetic.png',mimeType='image/png',buffer=img.getvalue()))
                photo.get_by_role('button',name='Save attach product or service photo').click()
                expect(page.get_by_text('image · Synthetic photo',exact=True)).to_be_visible()
                expect(feedback).to_contain_text('Photo saved.')
                expect(feedback).to_be_in_viewport()
                page.get_by_role('button',name='Preview attached photo 1').click()
                expect(page.get_by_role('img',name='Synthetic photo')).to_be_visible()
                assert page.locator('.tcdc-brandbar').evaluate('(el)=>el.getBoundingClientRect().top===0'), 'branding stays visible during catalogue scroll'
                # A valid, high-entropy JPEG meets the input budget but expands beyond the PNG budget.
                import random
                noisy=Image.frombytes('RGB',(1024,1024),random.Random(42).randbytes(1024*1024*3))
                jpg=io.BytesIO();noisy.save(jpg,format='JPEG',quality=25)
                expanded=io.BytesIO();Image.open(io.BytesIO(jpg.getvalue())).save(expanded,format='PNG')
                assert 0<len(jpg.getvalue())<=512*1024 and len(expanded.getvalue())>512*1024
                photo_input.set_input_files(dict(name='textured-fixture.jpg',mimeType='image/jpeg',buffer=jpg.getvalue()))
                photo.get_by_label('Photo description').fill('Synthetic textured JPEG')
                photo.get_by_role('button',name='Save attach product or service photo').click()
                expect(page.get_by_text('image · Synthetic textured JPEG',exact=True)).to_be_visible()
                expect(feedback).to_contain_text('Photo saved.')
                page.get_by_role('button',name='Preview attached photo 2').click()
                expect(page.get_by_role('img',name='Synthetic textured JPEG')).to_be_visible()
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
                page.get_by_role('button',name='Back to profiles').click();expect(page.locator('#profiles')).to_be_visible();expect(page.locator('#simple-workspace')).to_be_hidden()
                page.get_by_role('button',name='Sign out').click();expect(page.get_by_role('heading',name='Start your business')).to_be_visible();expect(page.locator('#session-actions')).to_be_hidden();expect(page.locator('#access')).to_be_visible()
                assert not errors,errors;print('PASS B03-FINAL mobile merchant browser flow');browser.close()
        finally:srv.shutdown();thread.join()
