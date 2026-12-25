#!/usr/bin/env python3
"""TCDC-UAT-04 Batch 4 acceptance (04P product action sheet, 04Q photo manager, 04R customer gallery, 04L preview pictures) on a LOCAL synthetic Worker.
Usage: scripts/uat04_batch4_run.sh <evidence-dir> [browsers...]. Local synthetic only; not hosted, real-device or WCAG certification."""
import sys, os, pathlib, re
from playwright.sync_api import sync_playwright, expect
base, out = sys.argv[1], pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
engine = os.environ.get('TCDC_BROWSER', 'chromium'); img = pathlib.Path('scripts/r02/images')
EMAIL, PASSWORD = 'r02-merchant@example.invalid', 'synthetic-r02-password'
def check(name, cond):
    print(('PASS ' if cond else 'FAIL ') + name, flush=True); assert cond, name
def no_overflow(pg): return pg.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1')
with sync_playwright() as p:
    kw = {'executable_path': os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')} if engine == 'chromium' else {}
    br = getattr(p, engine).launch(**kw); errors = []
    ctx = None
    for width, height in ((360, 740), (1280, 800)):
        ctx = br.new_context(viewport={'width': width, 'height': height}); m = ctx.new_page(); m.on('pageerror', lambda e: errors.append(str(e))); m.on('dialog', lambda d: d.accept())
        m.goto(base + '/merchant/personal'); m.get_by_label('Email address', exact=True).fill(EMAIL); m.get_by_label('Password', exact=True).fill(PASSWORD)
        m.get_by_role('button', name='Sign in to existing account').click(); m.get_by_role('button', name='Open business').click(); expect(m.locator('#simple-nav')).to_be_visible()
        m.get_by_role('button', name=re.compile(r'^(Catalogue|Products|Services)$')).click(); m.get_by_role('button', name='Add product', exact=True).click()
        q = m.locator('form.product-editor'); q.get_by_label('Product picture').set_input_files(str(img / 'cappuccino.png'))
        q.get_by_label('Product name').fill('Cappuccino %d' % width); q.get_by_role('button', name='More options').click(); q.get_by_label('Currency').select_option('UGX')
        q.get_by_label('Price (', exact=False).fill('150000'); q.get_by_role('button', name='Save as draft').click()
        expect(m.locator('#status')).to_have_text('Saved to your catalogue.', timeout=20000)
        # 04P: three-dot menu is a bottom sheet on phones and a positioned menu on desktop
        m.get_by_role('button', name=re.compile(r'^Actions for Cappuccino %d' % width)).first.click()
        sheet = m.locator('.p-menu:not([hidden])').first; expect(sheet).to_be_visible()
        labels = [b.inner_text() for b in sheet.locator('button').all()]
        want = ['Edit product', 'Manage photos', 'Update stock', 'Mark as sold out', 'Duplicate product', 'Preview as customer', 'Share product', 'Archive product']
        check('%d: action menu offers %s' % (width, ', '.join(want)), all(w in labels for w in want))
        check('%d: action menu is titled' % width, sheet.locator('.sheet-title').count() == 1)
        pos = sheet.evaluate('e=>getComputedStyle(e).position')
        check('%d: menu is a %s' % (width, 'bottom sheet' if width < 768 else 'positioned menu'), (pos == 'fixed') if width < 768 else (pos == 'absolute'))
        if width < 768:
            bb = sheet.bounding_box(); check('%d: bottom sheet sits at the bottom edge and fits the width' % width, abs((bb['y'] + bb['height']) - height) < 3 and bb['width'] <= width + 1)
        m.screenshot(path=str(out / ('sheet-%d.png' % width)))
        sheet.get_by_role('button', name='Manage photos').click()
        # 04Q: photo manager
        expect(m.get_by_role('heading', name='Product photos')).to_be_visible(); expect(m.locator('.photo-card')).to_have_count(1)
        check('%d: first photo is the cover and the proposed maximum is stated' % width, 'Cover photo' in m.locator('.photo-card').first.inner_text() and 'Proposed maximum: 5' in m.locator('.photo-manager').inner_text())
        gal = m.locator('input[type=file][aria-label="Choose from gallery"]'); cam = m.locator('input[type=file][aria-label="Take a photo"]')
        check('%d: photos can come from the gallery (multiple) or the camera' % width, gal.get_attribute('multiple') is not None and cam.get_attribute('capture') == 'environment')
        gal.set_input_files([str(img / 'croissant.png'), str(img / 'cake.png'), str(img / 'iced-latte.png')])
        expect(m.locator('.photo-card')).to_have_count(4, timeout=30000)
        check('%d: several photos were uploaded one by one and listed' % width, True)
        m.locator('.photo-card').last.get_by_role('button', name='Make cover').click()
        expect(m.locator('.photo-card').first.locator('.photo-label')).to_have_text('Cover photo', timeout=20000)
        check('%d: a photo can be made the cover' % width, m.locator('.photo-card').count() == 4 and m.get_by_role('button', name='Make cover').count() == 3)
        m.locator('.photo-card').nth(1).get_by_label('Photo description 2').fill('Side view of the cup')
        m.locator('.photo-card').nth(1).get_by_role('button', name='Move later').click(); m.wait_for_timeout(1200)
        gal.set_input_files(str(img / 'cake.png')); expect(m.locator('.photo-card')).to_have_count(5, timeout=30000)
        expect(m.get_by_text('You have reached the photo limit')).to_be_visible()
        check('%d: the fifth photo reaches the limit and adding more is offered no more' % width, m.locator('input[type=file][aria-label="Choose from gallery"]').count() == 0)
        check('%d: photo manager fits the viewport' % width, no_overflow(m)); m.screenshot(path=str(out / ('photos-%d.png' % width)))
        m.locator('.photo-card').last.get_by_role('button', name='Remove').click(); expect(m.locator('.photo-card')).to_have_count(4, timeout=20000)
        check('%d: a photo can be removed' % width, m.locator('input[type=file][aria-label="Choose from gallery"]').count() == 1)
        m.get_by_role('button', name='Save photos').click(); expect(m.locator('#status')).to_contain_text('Photos saved', timeout=20000)
        # preview: pictures drawn (04L) and the customer gallery (04R)
        m.get_by_role('button', name='Preview menu').click(); fr = m.frame_locator('iframe.preview-frame')
        expect(fr.locator('.menu-pic canvas').first).to_be_visible(timeout=20000)
        check('%d: the cover shows with a photo count badge' % width, fr.locator('.menu-card', has_text='Cappuccino %d' % width).locator('.more-photos').count() == 1 and fr.locator('.menu-card .ph').count() == 0)
        # the preview is a script-free sandbox, so the interactive gallery is exercised on the published customer page
        m.get_by_role('button', name=re.compile(r'^(Publish menu|Update menu with latest changes)$')).first.click(); expect(m.locator('#status')).to_contain_text('Menu', timeout=30000)
        m.get_by_role('button', name=re.compile(r'^Menu$')).first.click(); m.wait_for_timeout(1500)
        link = m.evaluate("()=>{const t=document.body.innerText+' '+[...document.querySelectorAll('a,input')].map(e=>e.href||e.value||'').join(' ');const r=/(https?:\\/\\/[^\\s]+)?\\/(shop|store)\\/[a-f0-9]{32}[^\\s]*/.exec(t);return r?r[0]:null}")
        check('%d: the menu tab exposes the public link' % width, link is not None)
        pub = ctx.new_page(); pub.on('pageerror', lambda e: errors.append(str(e)))
        pub.goto(link if link.startswith('http') else base + link); pub.wait_for_selector('.menu-card', timeout=20000)
        check('%d: published card shows a photo count badge' % width, pub.locator('.menu-card', has_text='Cappuccino %d' % width).locator('.more-photos').count() == 1)
        pub.locator('.menu-card', has_text='Cappuccino %d' % width).locator('button[data-act=view]').click()
        expect(pub.locator('.gallery .g-slide')).to_have_count(4, timeout=20000)
        check('%d: gallery has four photos, thumbnails and a counter' % width, pub.locator('.gallery .g-thumbs button').count() == 4 and pub.locator('.gallery .g-count').inner_text() == '1 / 4')
        check('%d: every photo has a description' % width, all(pub.locator('.gallery .g-slide img').nth(i).get_attribute('alt') for i in range(4)))
        pub.locator('.gallery .g-thumbs button').nth(2).click(); expect(pub.locator('.gallery .g-count')).to_have_text('3 / 4', timeout=10000)
        check('%d: thumbnails move the gallery' % width, True)
        check('%d: gallery does not overflow the page' % width, no_overflow(pub))
        pub.locator('.gallery .g-zoom').nth(2).click(); expect(pub.locator('#zoom-dialog')).to_be_visible(timeout=10000)
        check('%d: a photo can be zoomed and closed' % width, True)
        pub.locator('#zoom-dialog button', has_text='Close').click(); expect(pub.locator('#zoom-dialog')).to_be_hidden()
        pub.screenshot(path=str(out / ('gallery-%d.png' % width)))
        # UAT-05C: the live link appears inside the preview, and the owner can free unused storage safely (fresh photos are always kept)
        m.get_by_role('button', name=re.compile(r'^(Catalogue|Products|Services)$')).click(); m.get_by_role('button', name='Preview menu').click()
        live = m.locator('a', has_text='Open published menu'); expect(live).to_be_visible(timeout=20000)
        check('%d: preview offers the published menu link' % width, re.match(r'^/(store|shop)/', live.get_attribute('href') or '') is not None and live.get_attribute('target') == '_blank')
        m.get_by_role('button', name='Keep editing').click()
        m.get_by_role('button', name=re.compile(r'^Actions for Cappuccino %d' % width)).first.click(); m.locator('.p-menu:not([hidden])').first.get_by_role('button', name='Manage photos').click()
        m.get_by_role('button', name='Free up unused photo storage').click(); expect(m.locator('.photo-progress')).to_have_text('Nothing to remove.', timeout=20000)
        check('%d: recent photos are never removed by cleanup' % width, m.locator('.photo-card').count() == 4)
        ctx.close()
    check('no page errors', not errors)
    br.close()
