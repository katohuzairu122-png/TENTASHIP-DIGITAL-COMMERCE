#!/usr/bin/env python3
"""TCDC-UAT-01/02-RFINAL screen capture + layout audit on the LOCAL synthetic Worker (scripts/uat02/serve.mjs).
Usage: rfinal_capture.py <world-json> <out-dir> [label]. Synthetic data only; no credentials are written to the output.
Captures the major screens at 320/390/768/1024/1440 widths and records horizontal overflow and fixed-header overlap per screen."""
import sys, os, json, pathlib
from playwright.sync_api import sync_playwright, expect
world = json.loads(sys.argv[1]); base = world['base']; out = pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
label = sys.argv[3] if len(sys.argv) > 3 else 'shot'
browser_name = os.environ.get('TCDC_BROWSER', 'chromium')
WIDTHS = [int(w) for w in os.environ.get('RFINAL_WIDTHS', '390,1440').split(',')]
audit = []
def measure(page, name, w):
    r = page.evaluate("""()=>{const de=document.documentElement;const over=de.scrollWidth-de.clientWidth;
      const fixed=[...document.querySelectorAll('*')].filter(e=>{const s=getComputedStyle(e);return (s.position==='fixed'||s.position==='sticky')&&e.offsetHeight>0&&e.offsetWidth>0}).map(e=>({t:e.tagName+(e.id?'#'+e.id:''),top:Math.round(e.getBoundingClientRect().top),h:e.offsetHeight,pos:getComputedStyle(e).position}));
      const h1=document.querySelectorAll('h1').length;return {over,fixed,h1}}""")
    audit.append({'screen': name, 'width': w, **r})
def shot(page, name, w):
    page.wait_for_timeout(350); measure(page, name, w)
    page.screenshot(path=str(out / ('%s-%s-%d.png' % (label, name, w))), full_page=False)
def sign_in(page, cred):
    page.goto(base + '/merchant/personal'); page.wait_for_timeout(500)
def run(pw, w):
    b = getattr(pw, browser_name).launch(**({'executable_path': os.environ['CHROMIUM_PATH'], 'args': ['--no-sandbox']} if browser_name == 'chromium' and os.environ.get('CHROMIUM_PATH') else {}))
    ctx = b.new_context(viewport={'width': w, 'height': 800 if w < 700 else 900}, device_scale_factor=1); page = ctx.new_page()
    cred = world['merchant']
    page.goto(base + '/merchant/personal'); page.wait_for_timeout(600); shot(page, '01-signin', w)
    page.get_by_label('Email address', exact=True).fill(cred['email']); page.get_by_label('Password', exact=True).fill(cred['password'])
    page.get_by_role('button', name='Sign in to existing account').click(); expect(page.locator('#profile-list')).to_be_visible(timeout=20000); page.wait_for_timeout(900)
    shot(page, '02-my-businesses', w)
    for tag, name in (('products', 'Alpha Coffee House'), ('mixed', 'Beta Boutique'), ('services', 'Gamma Repairs')):
        if not page.locator('#profile-list').is_visible():
            page.get_by_role('button', name='My businesses', exact=True).click(); page.wait_for_timeout(500)
        page.locator('article.business-card').filter(has_text=name).get_by_role('button', name='Open business').click()
        expect(page.locator('#simple-nav')).to_be_visible(timeout=20000); page.wait_for_timeout(700)
        labels = [x.strip() for x in page.locator('#simple-nav button').all_inner_texts()]
        audit.append({'screen': 'nav-' + tag, 'width': w, 'labels': labels}); shot(page, '03-dashboard-' + tag, w)
        if tag == 'products':
            for t in ('Catalogue', 'Menu', 'More'):
                try:
                    page.locator('#simple-nav').get_by_role('button', name=t, exact=True).click(); page.wait_for_timeout(700); shot(page, '04-' + t.lower(), w)
                except Exception as e:
                    audit.append({'screen': 'tab-' + t, 'width': w, 'error': str(e)[:90]})
            links = page.evaluate("()=>[...document.querySelectorAll('#simple-view a[href]')].map(a=>a.getAttribute('href'))")
            audit.append({'screen': 'more-links', 'width': w, 'links': links})
    b.close()
with sync_playwright() as p:
    for w in WIDTHS: run(p, w)
(out / (label + '-audit.json')).write_text(json.dumps(audit, indent=1))
bad = [a for a in audit if a.get('over', 0) > 0]
print('screens captured:', len([a for a in audit if 'over' in a]), '| horizontal-overflow screens:', len(bad))
for a in audit:
    if 'labels' in a: print('nav', a['screen'], a['labels'])
    if 'links' in a: print('links', a['links'])
for a in bad: print('OVERFLOW', a['screen'], a['width'], a['over'])
