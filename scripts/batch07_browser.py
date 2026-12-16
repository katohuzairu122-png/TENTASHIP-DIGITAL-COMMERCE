"""Optional browser acceptance (requires installed Playwright and Chromium)."""
import tempfile,threading
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from playwright.sync_api import sync_playwright,expect
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.app import create_app
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.products import Products
class Quiet(WSGIRequestHandler):
    def log_message(self,*args): pass
with tempfile.TemporaryDirectory() as td:
    config=Config('test',Path(td)); migrate(config.database); i=Identity(config.database); u=i.register('merchant@example.test','password-12345','local')['id']; b=i.create_business(u,'Demo fashion')['id']; c=Catalogue(config.database); k=c.create(u,b,{'name':'Summer collection','industry':'fashion'})['id']; g=c.group(u,b,k,{'kind':'category','name':'Clothing'})['id']; e=c.entry(u,b,k,{'name':'Classic shirt','kind':'product','category_id':g})['id']; Products(config.database).replace(u,b,k,e,{'expected_revision':c.detail(u,b,k)['revision'],'details':{'description':'Cotton shirt','price':{'currency':'KWD','amount_minor':12500}}}); c.publish(u,b,k,{'expected_revision':c.detail(u,b,k)['revision']})
    with make_server('127.0.0.1',0,create_app(config),handler_class=Quiet) as srv:
        t=threading.Thread(target=srv.serve_forever,daemon=True); t.start(); root=f'http://127.0.0.1:{srv.server_port}'
        try:
            with sync_playwright() as p:
                browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']); page=browser.new_page(viewport={'width':1280,'height':800}); errors=[]; page.on('pageerror',lambda e:errors.append(str(e))); page.goto(root+'/merchant/design'); page.get_by_label('Email').fill('merchant@example.test'); page.get_by_label('Password').fill('password-12345'); page.get_by_role('button',name='Sign in').click(); expect(page.locator('#status')).to_have_text('Choose a catalogue to edit.'); print('Merchant sign-in and catalogue selection PASS'); page.get_by_role('button',name='Load design').click(); expect(page.locator('#status')).to_have_text('Design loaded.'); page.get_by_label('Template').select_option('menu'); page.get_by_label('Colour palette').select_option('plum'); page.get_by_label('Brand name').fill('Merchant Studio'); page.get_by_label('Tagline').fill('Designed for everyday use'); expect(page.locator('#preview')).to_contain_text('Merchant Studio'); expect(page.locator('#publish')).to_be_disabled(); print('Live preview and unsaved publish protection PASS'); page.get_by_role('button',name='Save draft design').click(); expect(page.locator('#status')).to_contain_text('Draft design saved'); guest=browser.new_page(); guest.goto(root+'/store/'+k); expect(guest.locator('body')).to_have_class('grid teal'); expect(guest.locator('body')).not_to_contain_text('Merchant Studio'); print('Guest sees unchanged published design PASS'); page.get_by_role('button',name='Publish saved catalogue').click(); expect(page.locator('#status')).to_have_text('Catalogue published.'); guest.reload(); expect(guest.locator('body')).to_have_class('menu plum'); expect(guest.get_by_role('heading',name='Classic shirt')).to_be_visible(); expect(guest.locator('.price')).to_have_text('KWD 12.500'); print('Publish and anonymous product display PASS');
                for width in [320,375,768,1280]:
                    for target in (guest,page):
                        target.set_viewport_size({'width':width,'height':850}); assert target.evaluate('document.documentElement.scrollWidth <= innerWidth'),(width,target.url)
                    print(f'Mobile/desktop overflow check {width}px PASS')
                guest.keyboard.press('Tab'); expect(guest.get_by_text('Skip to catalogue')).to_be_focused(); guest.keyboard.press('Enter'); expect(guest.locator('#main')).to_be_focused(); print('Keyboard skip link PASS'); assert page.evaluate('localStorage.length === 0 && sessionStorage.length === 0'); page.get_by_role('button',name='Sign out').click(); expect(page.locator('#auth')).to_be_visible(); print('Sign-out and no persistent browser token PASS'); assert not errors,errors; browser.close()
        finally: srv.shutdown(); t.join()
