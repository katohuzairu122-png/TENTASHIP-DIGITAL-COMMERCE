"""TCDC-CUSTOMER-ORDER-R02 visual evidence: capture the customer pages at 320/375/768/1920 px in light and dark colour schemes, in English, French and Arabic (RTL).
LOCAL synthetic Worker only. Usage: python3 scripts/customer_order_screens.py <serve-log-file> <outdir>
Screenshots are evidence of layout, not WCAG or real-device certification. Also records per-shot checks: horizontal overflow, document direction, untranslated-English leak in fr/ar."""
import json, os, re, sys
from playwright.sync_api import sync_playwright
log = open(sys.argv[1]).read().splitlines(); out = sys.argv[2]; os.makedirs(out, exist_ok=True)
world = json.loads(log[0]); base = world['base']; biz = world['business']
WIDTHS = (320, 375, 768, 1920); SCHEMES = ('light', 'dark'); LANGS = ('en', 'fr', 'ar')
PAGES = ('menu', 'basket', 'checkout', 'track')
rows = []
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/opt/pw-browsers/chromium')
    for lang in LANGS:
        for scheme in SCHEMES:
            for w in WIDTHS:
                if lang != 'en' and scheme == 'dark' and w not in (375, 1920): continue
                ctx = br.new_context(viewport={'width': w, 'height': 900 if w < 800 else 1080}, color_scheme=scheme, locale=lang, device_scale_factor=2 if w <= 768 else 1)
                ctx.add_init_script("try{localStorage.setItem('tcdc.locale','%s')}catch(e){}" % lang)
                pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
                pg.goto(base + '/shop/' + biz, wait_until='load'); pg.wait_for_timeout(250)
                shots = {'menu': None}
                # add an item so basket and checkout are meaningful
                pg.locator('[data-act=add]').first.click(); pg.wait_for_timeout(150)
                for name, path in (('menu', '/shop/' + biz), ('basket', '/shop/' + biz + '/basket'), ('checkout', '/shop/' + biz + '/checkout'), ('track', '/track-order')):
                    if name == 'track':
                        # place one synthetic order through the real checkout so My orders shows a card (saved on this device only)
                        try:
                            pg.goto(base + '/shop/' + biz + '/checkout', wait_until='load'); pg.click('#estimate'); pg.wait_for_selector('#estimate-result h3', timeout=8000)
                            pg.fill('#customer-name', 'Synthetic Customer'); pg.fill('#customer-phone', '+256700000000'); pg.check('#checkout-consent'); pg.click('#submit-order'); pg.wait_for_selector('#order-confirmation-link', timeout=8000)
                        except Exception as e:
                            print('ORDER-SEED-FAILED', lang, scheme, w, str(e)[:80])
                    pg.goto(base + path, wait_until='load'); pg.wait_for_timeout(400)
                    over = pg.evaluate('document.documentElement.scrollWidth-document.documentElement.clientWidth')
                    d = pg.evaluate('document.documentElement.dir'); lg = pg.evaluate('document.documentElement.lang')
                    body = pg.inner_text('body')
                    leak = [t for t in ('Continue to checkout', 'Place order', 'Add to basket', 'Keep shopping', 'Track your order', 'Check status', 'Continue shopping', 'Clear basket', 'Subtotal') if lang != 'en' and t in body]
                    fn = f'{name}-{lang}-{scheme}-{w}.png'; pg.screenshot(path=os.path.join(out, fn), full_page=False)
                    rows.append({'page': name, 'lang': lang, 'scheme': scheme, 'width': w, 'overflow_px': over, 'dir': d, 'html_lang': lg, 'english_leaks': leak, 'file': fn})
                    print(('OK  ' if over <= 1 and not leak and (d == 'rtl') == (lang == 'ar') else 'CHK ') + fn, over, d, leak)
                if errs: print('PAGE ERRORS', errs[:2])
                ctx.close()
    br.close()
json.dump(rows, open(os.path.join(out, 'screens.json'), 'w'), indent=1)
bad = [r for r in rows if r['overflow_px'] > 1 or r['english_leaks'] or (r['dir'] == 'rtl') != (r['lang'] == 'ar')]
print('SHOTS', len(rows), 'NEEDS ATTENTION', len(bad)); [print(' ', r['file'], r['overflow_px'], r['english_leaks']) for r in bad[:20]]
