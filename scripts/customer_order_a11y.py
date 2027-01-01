"""TCDC-CUSTOMER-ORDER-R01 block 7: automated layout and accessibility CHECKS of the customer pages (menu, checkout, track-order) in Chromium/Firefox/WebKit.
Usage: TCDC_BROWSER=chromium python3 scripts/customer_order_a11y.py <serve-log-file> <outdir>. LOCAL synthetic Worker only.
These are scripted heuristics, NOT a WCAG audit, NOT a screen-reader test and NOT a real-device test. FAIL = check failed (exit 1). NOTE = observation."""
import json, os, sys
from playwright.sync_api import sync_playwright
log = open(sys.argv[1]).read().splitlines(); out = sys.argv[2]; os.makedirs(out, exist_ok=True)
world = json.loads(log[0]); base = world['base']; biz = world['business']
rows = []; bad = 0
def check(key, label, ok, detail=''):
    global bad; rows.append({'key': key, 'label': label, 'ok': bool(ok), 'detail': detail}); bad += (not ok); print(('PASS ' if ok else 'FAIL ') + key + ' ' + label + ('' if ok else ' — ' + str(detail)[:300]))
def note(key, label, detail): rows.append({'key': key, 'label': label, 'note': True, 'detail': detail}); print('NOTE ' + key + ' ' + label + ' — ' + str(detail)[:300])
PAGES = [('menu', '/shop/' + biz), ('basket', '/shop/' + biz + '/basket'), ('checkout', '/shop/' + biz + '/checkout'), ('track-order', '/track-order')]
AUDIT = """() => { const vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' };
 const name = e => (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') && [...e.getAttribute('aria-labelledby').split(' ')].map(i => (document.getElementById(i) || {}).textContent || '').join(' ') || (e.labels && [...e.labels].map(l => l.textContent).join(' ')) || e.getAttribute('title') || e.placeholder || e.textContent || '').trim();
 const unnamed = [...document.querySelectorAll('input:not([type=hidden]),select,textarea,button,a[href]')].filter(vis).filter(e => !name(e)).map(e => e.outerHTML.slice(0, 80));
 const noAlt = [...document.images].filter(i => !i.hasAttribute('alt')).map(i => i.src.slice(-40));
 const small = [...document.querySelectorAll('button,a.button-link,input[type=checkbox],select')].filter(vis).map(e => { const t = e.type === 'checkbox' && e.closest('label') || e; const r = t.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), name(e).slice(0, 30)] }).filter(x => x[1] < 32 || x[0] < 32);
 return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, lang: document.documentElement.lang, title: document.title, h1: document.querySelectorAll('h1').length, unnamed, noAlt, small, viewportMeta: !!document.querySelector('meta[name=viewport]'), landmarks: { main: !!document.querySelector('main,[role=main]') } } }"""
with sync_playwright() as p:
    bn = os.environ.get('TCDC_BROWSER', 'chromium'); browser = getattr(p, bn).launch(**({'executable_path': '/opt/pw-browsers/chromium'} if bn == 'chromium' else {}))
    for w in (320, 390, 768):
        ctx = browser.new_context(viewport={'width': w, 'height': 800}); pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for name, path in PAGES:
            pg.goto(base + path, wait_until='load'); pg.wait_for_timeout(300); a = pg.evaluate(AUDIT); k = f'{name}@{w}'
            check(k + ':no-sideways-scroll', f'{name} has no horizontal scrolling at {w}px', a['overflow'] <= 1, a['overflow'])
            check(k + ':names', f'{name} controls have accessible names at {w}px', not a['unnamed'], a['unnamed'][:3])
            check(k + ':alt', f'{name} images have alt attributes at {w}px', not a['noAlt'], a['noAlt'][:3])
            if w == 390:
                check(k + ':basics', f'{name} has lang, title, viewport, one h1 and a main landmark', a['lang'] and a['title'] and a['viewportMeta'] and a['h1'] == 1 and a['landmarks']['main'], {x: a[x] for x in ('lang', 'title', 'h1', 'viewportMeta', 'landmarks')})
                if a['small']: note(k + ':small-targets', f'{name} controls under 32px', a['small'][:6])
        check(f'no-page-errors@{w}', f'no script errors at {w}px', not errs, errs[:2]); ctx.close()
    # keyboard: reach and use Add to basket without a mouse
    ctx = browser.new_context(viewport={'width': 390, 'height': 800}); pg = ctx.new_page(); pg.goto(base + '/shop/' + biz, wait_until='load')
    btn = pg.get_by_role('button', name='Add to basket').first; btn.focus(); ring = pg.evaluate("(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 || s.boxShadow !== 'none' })()")
    check('focus-visible', 'a focused button shows a visible focus indicator', ring)
    before = pg.locator('#basket-count').inner_text(); pg.keyboard.press('Enter'); pg.wait_for_timeout(200)
    check('keyboard-add', 'Add to basket works from the keyboard (Enter)', pg.locator('#basket-count').inner_text() != before or pg.locator('#basket-count').inner_text().strip() not in ('', '0'), pg.locator('#basket-count').inner_text())
    # text zoom 200%: enlarge the root font and check nothing spills sideways
    pg.goto(base + '/shop/' + biz + '/checkout', wait_until='load'); pg.evaluate("document.documentElement.style.setProperty('font-size','200%','important')"); pg.wait_for_timeout(200)
    check('zoom-200', 'checkout has no horizontal scrolling at 200% text size', pg.evaluate('document.documentElement.scrollWidth-document.documentElement.clientWidth') <= 1)
    # reduced motion: loader and animations stop
    ctx2 = browser.new_context(viewport={'width': 390, 'height': 800}, reduced_motion='reduce'); p2 = ctx2.new_page(); p2.goto(base + '/shop/' + biz, wait_until='load')
    running = p2.evaluate("document.getAnimations().filter(a=>a.playState==='running'&&a.effect&&a.effect.getTiming().iterations===Infinity).length")
    check('reduced-motion', 'no endless animation runs when the visitor asks for reduced motion', running == 0, running)
    # Arabic: right-to-left document direction when the visitor language is Arabic
    ctx3 = browser.new_context(viewport={'width': 390, 'height': 800}, locale='ar'); p3 = ctx3.new_page(); p3.goto(base + '/track-order', wait_until='load'); p3.wait_for_timeout(400)
    note('rtl', 'Arabic browser locale on /track-order', {'dir': p3.evaluate('document.documentElement.dir'), 'lang': p3.evaluate('document.documentElement.lang')})
    browser.close()
json.dump({'rows': rows, 'failed': bad}, open(os.path.join(out, 'a11y.json'), 'w'), indent=1)
print('CHECKS FAILED: %d' % bad if bad else 'ALL CHECKS PASSED'); sys.exit(1 if bad else 0)
