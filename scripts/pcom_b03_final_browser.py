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
                d=dict(account_name='Synthetic seller',phone='+256000000000',business_name='Synthetic shop',legal_identity='individual',workspace='personal',operating_model='home',activity='mixed',country='UG',timezone='Africa/Kampala',request_key=secrets.token_hex(24),email='synthetic@example.test',password='password-12345');r=page.request.post(base+'/api/v1/pcom/register',data=d);assert r.status==201,r.text()
                page.goto(base+'/merchant/personal',timeout=10000);page.get_by_label('Email',exact=True).fill(d['email']);page.get_by_label('Password (at least 12 characters)').fill(d['password']);page.get_by_role('button',name='Sign in to existing account').click();page.get_by_role('button',name='Open business').click();page.get_by_role('button',name='Catalogue',exact=True).click();page.get_by_label('Catalogue name').fill('Synthetic catalogue');page.get_by_role('button',name='Save create catalogue',exact=True).click();expect(page.locator('#simple-view')).to_contain_text('Draft revision')
                add=page.locator('form').filter(has=page.get_by_role('heading',name='Add product or service',exact=True));add.get_by_label('Name',exact=True).fill('Synthetic shirt');add.get_by_role('button',name='Save add product or service').click();expect(page.get_by_role('heading',name='Synthetic shirt')).to_be_visible()
                price=page.locator('form').filter(has=page.get_by_role('heading',name='Description and price',exact=True));price.get_by_label('Currency',exact=True).select_option('USD');price.get_by_label('Price in currency units (blank: price on request)',exact=True).fill('12.99');old_price=price.element_handle();page.evaluate("()=>{window.__b03Status=0;new MutationObserver(()=>{window.__b03Status++;}).observe(document.getElementById('status'),{childList:true,characterData:true,subtree:true});}")
                # Saving re-renders the whole view and re-enables submits only after the status line is written; wait for that write so the next form's input is not typed into a form that is about to be replaced. The page's CSP blocks wait_for_function, so poll inside evaluate.
                price.get_by_role('button',name='Save description and price').click();page.evaluate("form=>new Promise((ok,fail)=>{const start=Date.now();const poll=()=>{if(window.__b03Status>0)return ok(true);if(Date.now()-start>15000)return fail(new Error('price save did not finish: form connected='+form.isConnected+', status='+document.getElementById('status').textContent));setTimeout(poll,50);};poll();})",old_price);expect(page.locator('#status')).to_have_text('Saved.');expect(price.get_by_label('Price in currency units (blank: price on request)',exact=True)).to_have_value('12.99')
                variant=page.locator('form').filter(has=page.get_by_role('heading',name='Add variation',exact=True));variant.get_by_label('SKU',exact=True).fill('blue');variant.get_by_label('Option name (e.g. Size)',exact=True).fill('Color');variant.get_by_label('Option value',exact=True).fill('Blue');variant.get_by_label('Variant price (blank: base price)',exact=True).fill('14.99');variant.get_by_role('button',name='Save add variation').click();expect(page.get_by_text('blue · Color: Blue',exact=True)).to_be_visible()
                img=io.BytesIO();Image.new('RGB',(2,2),'red').save(img,format='PNG');photo=page.locator('form').filter(has=page.get_by_role('heading',name='Attach product or service photo',exact=True));photo.get_by_label('Photo (PNG/JPEG, max 512 KiB)',exact=True).set_input_files(dict(name='synthetic.png',mimeType='image/png',buffer=img.getvalue()));photo.get_by_label('Photo description').fill('Synthetic photo');photo.get_by_role('button',name='Save attach product or service photo').click();expect(page.get_by_text('image · Synthetic photo',exact=True)).to_be_visible();page.get_by_role('button',name='Preview attached photo 1').click();expect(page.get_by_role('img',name='Synthetic photo')).to_be_visible();page.get_by_role('button',name='Orders',exact=True).click();expect(page.get_by_text('No orders yet.')).to_be_visible();page.get_by_role('button',name='Appointments',exact=True).click();expect(page.get_by_text('No appointment requests yet.')).to_be_visible()
                for width in (320,375,768,1280):
                    page.set_viewport_size({'width':width,'height':850});assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),width
                assert not errors,errors;print('PASS B03-FINAL mobile merchant browser flow');browser.close()
        finally:srv.shutdown();thread.join()
