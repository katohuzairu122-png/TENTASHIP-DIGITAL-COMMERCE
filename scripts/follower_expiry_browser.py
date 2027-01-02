#!/usr/bin/env python3
"""Real browser expiry acceptance against opt-in synthetic loopback seed only."""
import argparse, json, os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from business_link_browser import read_fixture

ap=argparse.ArgumentParser()
ap.add_argument('fixture_log')
ap.add_argument('output',type=Path)
ap.add_argument('--engine',choices=('chromium','firefox','webkit'),default='chromium')
args=ap.parse_args()
world,_=read_fixture(args.fixture_log)
assert '"follower_expiry_ready":true' in Path(args.fixture_log).read_text()
args.output.mkdir(parents=True,exist_ok=True)
base,b=world['base'],world['business']
with sync_playwright() as p:
    options={}
    if args.engine=='chromium' and os.environ.get('CHROMIUM_PATH'): options['executable_path']=os.environ['CHROMIUM_PATH']
    browser=getattr(p,args.engine).launch(**options)
    try:
        for lang,button,direction in [('fr','Suivre à nouveau','ltr'),('ar','تابع مجددًا','rtl'),('en','Follow again','ltr')]:
            ctx=browser.new_context(viewport={'width':390,'height':844},locale=lang)
            page=ctx.new_page()
            page.add_init_script("localStorage.setItem('tcdc.locale',"+json.dumps(lang)+");if(!localStorage.getItem("+json.dumps('tcdc.follow.'+b)+"))localStorage.setItem("+json.dumps('tcdc.follow.'+b)+",JSON.stringify({k:'e'.repeat(64),s:'on'}));")
            mutations=[]
            page.on('request',lambda req: mutations.append(req.url) if req.method=='POST' and '/public/followers' in req.url and not req.url.endswith('/status') else None)
            page.goto(base+'/b/coffee-house')
            page.locator('#open-details').click()
            expect(page.get_by_role('button',name=button,exact=True)).to_be_enabled()
            assert page.locator('html').get_attribute('dir')==direction
            close={'en':'Close','fr':'Fermer','ar':'إغلاق'}[lang]
            expect(page.locator('#info-dialog').get_by_role('button',name=close,exact=True)).to_be_visible()
            action=page.get_by_role('button',name=button,exact=True)
            assert action.bounding_box()['height']>=43.9,(lang,action.bounding_box())
            page.set_viewport_size({'width':320,'height':844})
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            page.set_viewport_size({'width':390,'height':844})
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            assert not mutations,'Opening the menu/details must not renew or register consent'
            page.screenshot(path=args.output/(lang+'-expired-mobile.png'),full_page=True)
            page.set_viewport_size({'width':1280,'height':900})
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            page.screenshot(path=args.output/(lang+'-expired-desktop.png'),full_page=True)
            if lang=='en':
                action.focus()
                action.press('Enter')
                expect(page.get_by_role('button',name='Following. Tap to stop')).to_be_enabled()
                assert len(mutations)==1 and mutations[0].endswith('/renew')
                page.screenshot(path=args.output/'en-renewed-desktop.png',full_page=True)
                # Existing customer Home provides holder removal without visiting a storefront.
                page.goto(base+'/discover')
                page.get_by_text('My saved follows',exact=True).click()
                page.get_by_role('button',name='Remove saved follow').click()
                expect(page.get_by_text('You no longer follow this business.',exact=True)).to_be_visible()
                assert page.evaluate("localStorage.getItem("+json.dumps('tcdc.follow.'+b)+")") is None
                assert len(mutations)==2 and mutations[1].endswith('/remove')
                page.screenshot(path=args.output/'en-removed-desktop.png',full_page=True)
            print('PASS',lang,'viewport, direction, expiry, no implicit renewal'+(', explicit renewal and Home removal' if lang=='en' else ''),flush=True)
            ctx.close()
    finally: browser.close()
