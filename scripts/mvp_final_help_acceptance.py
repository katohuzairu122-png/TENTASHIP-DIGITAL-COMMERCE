"""MVP-FINAL browser check of /help on a fresh synthetic local Worker (loopback only). Usage: mvp_final_help_acceptance.py <base> <evidence-dir>"""
import sys, pathlib
from playwright.sync_api import sync_playwright
base, out = sys.argv[1], pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
def check(ok, msg):
    print(('PASS ' if ok else 'FAIL ') + msg, flush=True)
    if not ok: sys.exit(1)
with sync_playwright() as p:
    import os
    b = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None)
    pg = b.new_context(viewport={'width': 390, 'height': 800}).new_page()
    pg.goto(base + '/help'); pg.wait_for_selector('#home')
    check(pg.is_visible('#home') and not pg.is_visible('#terms'), 'Help home shows; policies hidden')
    check(pg.is_visible('#draft-banner'), 'draft banner visible on home')
    pg.screenshot(path=str(out / 'help-home.png'))
    pg.goto(base + '/help#terms'); pg.wait_for_selector('#terms', state='visible')
    check('does not guarantee' in pg.inner_text('#home') or pg.is_visible('#draft-banner'), 'terms page shows draft banner')
    pg.screenshot(path=str(out / 'help-terms.png'))
    pg.goto(base + '/help#report-business'); pg.fill('#rb-id', 'a' * 32); pg.click('#f-report button[type=submit]')
    pg.locator('#status:not(:empty)').wait_for()
    check('not currently listed' in pg.inner_text('#status'), 'unknown business is refused with a plain message')
    check(pg.evaluate("() => document.documentElement.scrollWidth<=window.innerWidth+1"), 'no horizontal overflow at 390px')
    pg.goto(base + '/help#case'); pg.fill('#cs-id', 'b' * 32); pg.fill('#cs-key', 'c' * 64); pg.click('#f-case button[type=submit]')
    pg.locator('#status', has_text='could not find').wait_for(timeout=5000)
    check('could not find' in pg.inner_text('#status'), 'unknown case key is refused')
    pg.screenshot(path=str(out / 'help-case.png'))
    b.close()
print('ALL PASS')
