"""Optional Playwright acceptance: run on a host permitting local HTTP navigation."""
import tempfile,threading,os
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from playwright.sync_api import sync_playwright,expect
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.app import create_app
from tcdc.identity import Identity
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as td:
    cfg=Config('test',Path(td));migrate(cfg.database);i=Identity(cfg.database);u=i.register('merchant@example.test','password-12345','local')['id'];b=i.create_business(u,'Demo shop')['id']
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as srv:
        t=threading.Thread(target=srv.serve_forever,daemon=True);t.start()
        try:
            with sync_playwright() as p:
                browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);page=browser.new_page(viewport={'width':1280,'height':800});errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(f'http://127.0.0.1:{srv.server_port}/merchant',timeout=10000);page.get_by_label('Email').fill('merchant@example.test');page.get_by_label('Password').fill('password-12345');page.get_by_role('button',name='Sign in',exact=True).click();expect(page.locator('#view')).to_contain_text('Demo shop');page.get_by_role('button',name='Branches and staff',exact=True).click();page.get_by_label('Branch name').fill('Main');page.get_by_role('button',name='Create branch',exact=True).click();expect(page.locator('#view')).to_contain_text('Main');page.get_by_role('button',name='Catalogues',exact=True).click();page.get_by_label('Name',exact=True).fill('Demo catalogue');page.get_by_role('button',name='Create catalogue',exact=True).click();expect(page.locator('#view')).to_contain_text('Status: draft');f=page.locator('form').filter(has=page.get_by_role('heading',name='Add product or service'));f.get_by_label('Name').fill('Shirt');f.get_by_role('button',name='Add entry').click();expect(page.locator('#view')).to_contain_text('Shirt');page.get_by_role('button',name='Publish current draft').click();expect(page.locator('#view')).to_contain_text('Status: published');print('Login, branch creation, catalogue, item and publish PASS');
                for width in (320,375,768,1280):
                    page.set_viewport_size({'width':width,'height':850});assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),width
                print('Responsive overflow checks PASS');assert page.evaluate('localStorage.length===0 && sessionStorage.length===0');page.get_by_role('button',name='Sign out',exact=True).click();expect(page.locator('#auth')).to_be_visible();assert not errors,errors;print('Logout and no persistent token PASS');browser.close()
        finally:srv.shutdown();t.join()
