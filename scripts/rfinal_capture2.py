#!/usr/bin/env python3
"""RFINAL: capture the onboarding wizard, account settings, catalogue actions, full-screen preview and settings screens. Synthetic data only."""
import sys, os, json, pathlib
from playwright.sync_api import sync_playwright, expect
world = json.loads(sys.argv[1]); base = world['base']; out = pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True); label = sys.argv[3] if len(sys.argv) > 3 else 'shot'
bn = os.environ.get('TCDC_BROWSER', 'chromium'); sizes = [int(x) for x in os.environ.get('RFINAL_WIDTHS', '390,1440').split(',')]
with sync_playwright() as p:
    launch = {'executable_path': os.environ['CHROMIUM_PATH'], 'args': ['--no-sandbox']} if bn == 'chromium' and os.environ.get('CHROMIUM_PATH') else {}
    b = getattr(p, bn).launch(**launch)
    for w in sizes:
        pg = b.new_context(viewport={'width': w, 'height': 820 if w < 700 else 900}).new_page(); cred = world['merchant']
        def shot(n):
            pg.wait_for_timeout(400); pg.screenshot(path=str(out / ('%s-%s-%d.png' % (label, n, w))))
            over = pg.evaluate("document.documentElement.scrollWidth-document.documentElement.clientWidth"); print('shot', n, w, 'overflow', over)
        pg.goto(base + '/merchant/personal'); pg.get_by_role('button', name='Create an account').click(); shot('10-register-step1')
        pg.locator('#reg-name').fill('Synthetic Newcomer'); pg.locator('#reg-email').fill('newcomer%d@example.invalid' % w); pg.locator('#reg-password').fill('synthetic-newcomer-pass')
        pg.get_by_role('button', name='Create account', exact=True).click(); pg.wait_for_selector('#phone', state='visible', timeout=25000); pg.locator('#phone').fill('+256000000001'); pg.get_by_role('button', name='Continue').click(); pg.get_by_label('Business name').fill('Demo Salon'); pg.locator('#choice-activity button[data-v=services]').click(); shot('11-register-step2')
        pg.get_by_role('button', name='Continue').click(); shot('12-register-step3'); pg.get_by_role('button', name='Continue').click(); shot('13-register-review')
        pg.goto(base + '/merchant/personal'); pg.get_by_label('Email address', exact=True).fill(cred['email']); pg.get_by_label('Password', exact=True).fill(cred['password']); pg.get_by_role('button', name='Sign in to existing account').click()
        expect(pg.locator('#profile-list')).to_be_visible(timeout=20000); pg.get_by_role('button', name='Account', exact=True).click(); expect(pg.locator('#account-security')).to_be_visible(); shot('14-account-settings')
        pg.get_by_role('button', name='My businesses', exact=True).click(); pg.locator('article.business-card').filter(has_text='Alpha Coffee House').get_by_role('button', name='Open business').click(); expect(pg.locator('#simple-nav')).to_be_visible(timeout=20000)
        pg.locator('#simple-nav').get_by_role('button', name='Products', exact=True).click(); pg.wait_for_timeout(800)
        pg.get_by_role('button', name='Actions for Cappuccino').click(); shot('15-product-actions')
        pg.keyboard.press('Escape'); pg.get_by_role('button', name='Preview menu').click(); pg.wait_for_selector('.preview-frame', timeout=20000); shot('16-preview-desktop')
        pg.get_by_role('button', name='Mobile', exact=True).click(); shot('17-preview-mobile-mode'); pg.get_by_role('button', name='Keep editing').click(); pg.wait_for_timeout(500)
        pg.locator('#simple-nav').get_by_role('button', name='More', exact=True).click(); pg.wait_for_timeout(500); shot('18-more')
        pg.get_by_role('button', name='Locations', exact=True).click(); expect(pg.locator('#locations')).to_be_visible(); shot('19-business-settings-locations')
        pg.context.close()
    b.close()
