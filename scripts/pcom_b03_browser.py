"""Real mobile browser acceptance for authorized local navigation environments."""
import os,tempfile,threading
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
        thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
        try:
            with sync_playwright() as p:
                browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);page=browser.new_page(viewport={'width':375,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(f'http://127.0.0.1:{srv.server_port}/merchant/personal',timeout=10000);page.get_by_label('Email',exact=True).fill('synthetic@example.test');page.get_by_label('Password (at least 12 characters)').fill('password-12345');page.get_by_role('button',name='Create a personal account and business').click();page.get_by_label('Personal name').fill('Synthetic person');page.get_by_label('Declared telephone').fill('+256000000000');page.get_by_label('Trading name').fill('Synthetic shop');page.get_by_role('button',name='Create private commercial profile').click();expect(page.locator('#status')).to_contain_text('Sign in to continue');page.get_by_label('Password (at least 12 characters)').fill('password-12345');page.get_by_role('button',name='Sign in to existing account').click();expect(page.locator('#profile-list')).to_contain_text('Synthetic shop');page.get_by_role('button',name='Manage operational locations').click();expect(page.locator('#location-list')).to_contain_text('Default operational location');page.get_by_role('button',name='Add another commercial profile').click();page.get_by_label('Trading name').fill('Synthetic services');page.get_by_label('Commercial activity').select_option('services');page.get_by_role('button',name='Create private commercial profile').click();expect(page.locator('#profile-list')).to_contain_text('Synthetic services');page.get_by_role('button',name='Catalogue',exact=True).click();page.get_by_label('Catalogue name').fill('Services');page.get_by_role('button',name='Save create catalogue',exact=True).click();expect(page.locator('#simple-view')).to_contain_text('Draft revision');page.get_by_label('Type',exact=True).select_option('service');page.get_by_label('Name',exact=True).last.fill('Nails');page.get_by_role('button',name='Save add product or service',exact=True).click();expect(page.locator('#simple-view')).to_contain_text('Nails');assert not errors,errors;print('PASS mobile workspace and service creation');browser.close()
        finally:srv.shutdown();thread.join()
