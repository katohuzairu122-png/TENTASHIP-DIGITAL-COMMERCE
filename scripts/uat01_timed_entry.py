#!/usr/bin/env python3
"""TCDC-UAT-01: automated, scripted add-and-publish timing against the LOCAL synthetic Worker (scripts/r02/serve.mjs approved).
Measures the fewest-interaction path: Catalogue > Add product > picture, name, price > Save & publish. This is an AUTOMATED path
measurement (it does not model reading, thinking or camera time) and is NOT a human usability test."""
import re
import sys, os, time, pathlib
from playwright.sync_api import sync_playwright, expect
base, out = sys.argv[1], pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
img = pathlib.Path(__file__).parent / 'r02' / 'images' / 'cappuccino.png'
with sync_playwright() as p:
    br = p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome'))
    for width in (320, 390):
        c = br.new_context(viewport={'width': width, 'height': 800}); m = c.new_page(); errs = []; m.on('pageerror', lambda e: errs.append(str(e)))
        m.goto(base + '/merchant/personal')
        m.get_by_label('Email address', exact=True).fill('r02-merchant@example.invalid'); m.get_by_label('Password', exact=True).fill('synthetic-r02-password')
        m.get_by_role('button', name='Sign in to existing account').click(); m.get_by_role('button', name='Open business').click(); expect(m.locator('#simple-nav')).to_be_visible()
        taps = fields = 0; t0 = time.perf_counter()
        m.get_by_role('button', name=re.compile(r'^(Catalogue|Products|Services)$')).click(); taps += 1
        m.get_by_role('button', name='Add product', exact=True).click(); taps += 1
        m.get_by_label('Product picture').set_input_files(str(img)); taps += 1; fields += 1
        m.get_by_label('Product name').fill(f'Timed sample {width}'); fields += 1
        m.get_by_label('Price (', exact=False).fill('2500'); fields += 1
        m.get_by_role('button', name='Save & publish').click(); taps += 1
        expect(m.locator('#status')).to_have_text('Saved and added to your menu.')
        dt = time.perf_counter() - t0
        expect(m.get_by_role('button', name=f'Edit product: Timed sample {width}')).to_contain_text('On menu')
        print(f'width={width} elapsed_s={dt:.2f} taps={taps} fields={fields} advanced_settings_opened=0 page_errors={len(errs)}')
        m.screenshot(path=str(out / f'timed-{width}-after-publish.png')); c.close()
    br.close()
