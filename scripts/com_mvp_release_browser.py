"""Synthetic browser acceptance of public discovery, merchant links and administrator review."""
import os,tempfile,threading
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from playwright.sync_api import sync_playwright,expect
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.app import create_app
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.pcom import PCOM
from tcdc.pcom_storefront import PersonalStorefront
from tcdc.discovery import Discovery
from tcdc.platform import Platform
from tcdc.requests import Requests

class Quiet(WSGIRequestHandler):
    def log_message(self,*a):pass

def run():
    with tempfile.TemporaryDirectory() as root:
        cfg=Config('test',Path(root));migrate(cfg.database)
        i=Identity(cfg.database);u=i.register('release@example.test','password-12345','release')['id']
        t=i.login('release@example.test','password-12345','release')['access_token']
        b=i.create_business(u,'Synthetic home bakery')['id']
        PCOM(cfg).merchant(t,b,dict(legal_identity='individual',workspace='personal',operating_model='home',activity='mixed',country='UG',expected_revision=0))
        cat=Catalogue(cfg.database);k=cat.create(u,b,{'name':'Synthetic cakes'})['id']
        cat.entry(u,b,k,{'name':'Synthetic birthday cake','kind':'product'})
        i.create_branch(u,b,'Synthetic branch','UTC')
        sf=PersonalStorefront(cfg).merchant(t,b,{'catalogue_id':k,'alias':'release-bakery','expected_revision':0})
        Discovery(cfg).merchant(t,b,{'enabled':True,'expected_revision':None})
        op=Platform(cfg).provision('Synthetic operator','operator',30)['access_token']
        with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as srv:
            thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start();base=f'http://127.0.0.1:{srv.server_port}'
            try:
                with sync_playwright() as pw:
                    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
                    admin=browser.new_page();guest=browser.new_page(viewport={'width':375,'height':850});errors=[]
                    for page in (admin,guest):page.on('pageerror',lambda e:errors.append(str(e)))
                    guest.goto(base+'/');expect(guest.locator('#status')).to_contain_text('0 businesses found')
                    admin.goto(base+'/platform')
                    admin.get_by_text('Legacy synthetic access (before named-mode transition only)',exact=True).click()
                    admin.locator('#credential').fill(op)
                    admin.get_by_role('button',name='Open console').click()
                    expect(admin.locator('#admin-shell')).to_be_visible(timeout=25000); admin.locator('#admin-menu-toggle').click() if admin.locator('#admin-menu-toggle').is_visible() and admin.locator('#admin-menu-toggle').get_attribute('aria-expanded')=='false' else None; admin.locator('#admin-nav [data-admin-target=business-governance]').click()
                    admin.get_by_role('button',name='Review commerce participation — Synthetic home bakery').click()
                    panel=admin.locator('section').filter(has=admin.get_by_role('heading',name='Commerce review: Synthetic home bakery',exact=True)).last
                    expect(panel).to_be_visible()
                    for cb in panel.locator('input[type=checkbox]').all():cb.check()
                    panel.get_by_label('Review reason').fill('Synthetic release acceptance')
                    admin.on('dialog',lambda d:d.accept())
                    __import__('tests.approvals',fromlist=['a']).approve(cfg.database,b)  # publication approval is a separate, review-centre decision (UAT-02)
                    panel.get_by_role('button',name='Record local review').click()
                    expect(admin.locator('#status')).to_have_text('Updated')
                    cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']})
                    Requests(cfg).settings(u,b,k,{'kind':'quote','enabled':True})
                    guest.reload();expect(guest.locator('#status')).to_contain_text('1 business found')
                    guest.get_by_label('Business, product or service').fill('birthday')
                    guest.get_by_role('button',name='Search',exact=True).click()
                    expect(guest.locator('#results')).to_contain_text('Synthetic birthday cake')
                    guest.get_by_role('link',name='Open menu').click()
                    expect(guest.get_by_role('link',name='Request a quotation')).to_be_visible()
                    guest.goto(base+sf['alias_path']);expect(guest).to_have_url(base+sf['path'])
                    guest.get_by_role('link',name='Request a quotation').click()
                    expect(guest.locator('#mode')).to_have_value('quote')
                    guest.locator('#requirements').fill('Synthetic celebration')
                    guest.get_by_role('button',name='Submit request').click()
                    expect(guest.locator('#submission')).to_contain_text('Request submitted')
                    assert not errors,errors
                    for width in (320,375,768,1280):
                        guest.set_viewport_size({'width':width,'height':850})
                        assert guest.evaluate('document.documentElement.scrollWidth <= innerWidth'),width
                    browser.close()
                    print('PASS synthetic administrator review, discovery, alias and quotation submission')
            finally:srv.shutdown();thread.join()
if __name__=='__main__':run()
