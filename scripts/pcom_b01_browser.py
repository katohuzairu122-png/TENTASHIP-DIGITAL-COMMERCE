"""Optional real browser acceptance on an authorized local navigation environment."""
import os,tempfile,threading
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from playwright.sync_api import sync_playwright,expect
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.app import create_app
class Quiet(WSGIRequestHandler):
    def log_message(self,*a):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database);i=Identity(cfg.database);u=i.register('merchant@example.test','password-12345','browser')['id'];i.create_business(u,'Synthetic shop')
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as srv:
        thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
        try:
            with sync_playwright() as p:
                browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);page=browser.new_page(viewport={'width':375,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(f'http://127.0.0.1:{srv.server_port}/merchant',timeout=10000);page.get_by_label('Email').fill('merchant@example.test');page.get_by_label('Password').fill('password-12345');page.get_by_role('button',name='Sign in',exact=True).click();page.get_by_role('button',name='Participation profile').click();expect(page.locator('#view')).to_contain_text('not yet enrolled');page.get_by_label('Legal identity').select_option('company');page.get_by_label('Workspace').select_option('personal');page.get_by_role('button',name='Save classification').click();expect(page.locator('#view')).to_contain_text('Enrolled · revision 1');expect(page.locator('#view')).to_contain_text('publication: No');assert not errors,errors;print('PASS mobile participation classification and private default');browser.close()
        finally:srv.shutdown();thread.join()
