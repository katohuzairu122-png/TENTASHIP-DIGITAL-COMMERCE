"""TCDC-CUSTOMER-ORDER-R01 block 6: MEASURED customer-page performance against the LOCAL synthetic Worker (loopback only).
Usage: python3 scripts/customer_order_perf.py <serve-log-file> <outdir> [runs]
Chromium only (uses CDP throttling). Profiles: 'loopback' (no throttling), 'cpu-4x' (4x CPU slowdown only, isolates parse/render cost) and 'slow-4g' (150 ms RTT, 1.6 Mbit/s down, 750 kbit/s up, 4x CPU slowdown).
These are single-machine synthetic measurements, NOT production, real-device or Lighthouse results, and they never fail the run."""
import json, os, statistics, sys, time
from playwright.sync_api import sync_playwright
log = open(sys.argv[1]).read().splitlines(); out = sys.argv[2]; RUNS = int(sys.argv[3]) if len(sys.argv) > 3 else 5; os.makedirs(out, exist_ok=True)
world = json.loads(log[0]); base = world['base']; biz = world['business']
PROFILES = {'loopback': None, 'cpu-4x': {'latency': 0, 'down': -1, 'up': -1, 'cpu': 4}, 'slow-4g': {'latency': 150, 'down': 1.6e6 / 8, 'up': 750e3 / 8, 'cpu': 4}}
PAGES = [('menu', '/shop/' + biz), ('checkout', '/shop/' + biz + '/checkout'), ('track-order', '/track-order')]
PROBE = """() => new Promise(res => { let lcp = 0; try { new PerformanceObserver(l => { for (const e of l.getEntries()) lcp = Math.max(lcp, e.startTime) }).observe({type: 'largest-contentful-paint', buffered: true}) } catch (e) {}
  setTimeout(() => { const n = performance.getEntriesByType('navigation')[0], r = performance.getEntriesByType('resource'); const by = {};
    for (const x of r) { const k = /\\.css/.test(x.name) ? 'css' : /\\.js/.test(x.name) ? 'js' : /\\/media\\//.test(x.name) || /\\.(png|jpg|webp)/.test(x.name) ? 'image' : 'other'; by[k] = (by[k] || 0) + (x.encodedBodySize || 0) }
    res({dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), lcp: Math.round(lcp), html_bytes: n.encodedBodySize || 0, requests: r.length + 1, bytes_by_type: by, dom_nodes: document.getElementsByTagName('*').length, images: document.images.length, lazy_images: [...document.images].filter(i => i.loading === 'lazy').length}) }, 400) }) """
def med(v): return int(statistics.median(v)) if v else None
results = {}
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/opt/pw-browsers/chromium')
    for pname, prof in PROFILES.items():
        for page_name, path in PAGES:
            runs = []
            for _ in range(RUNS):
                ctx = browser.new_context(viewport={'width': 390, 'height': 844}); pg = ctx.new_page(); cdp = ctx.new_cdp_session(pg)
                if prof:
                    cdp.send('Network.enable'); cdp.send('Network.emulateNetworkConditions', {'offline': False, 'latency': prof['latency'], 'downloadThroughput': prof['down'], 'uploadThroughput': prof['up']}); cdp.send('Emulation.setCPUThrottlingRate', {'rate': prof['cpu']})
                pg.goto(base + path, wait_until='load', timeout=60000); runs.append(pg.evaluate(PROBE)); ctx.close()
            agg = {k: med([r[k] for r in runs]) for k in ('dcl', 'load', 'lcp', 'html_bytes', 'requests', 'dom_nodes', 'images', 'lazy_images')}
            agg['bytes_by_type'] = runs[0]['bytes_by_type']; agg['runs'] = RUNS; results[pname + '/' + page_name] = agg
            print(f"{pname:9} {page_name:12} DCL {agg['dcl']:>5} ms  load {agg['load']:>5} ms  LCP {agg['lcp']:>5} ms  html {agg['html_bytes']:>7} B  req {agg['requests']:>3}  nodes {agg['dom_nodes']:>5}  img {agg['images']} (lazy {agg['lazy_images']})  bytes {agg['bytes_by_type']}")
    # interaction latency on the menu (slow-4g CPU, no network needed)
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}); pg = ctx.new_page(); cdp = ctx.new_cdp_session(pg); cdp.send('Emulation.setCPUThrottlingRate', {'rate': 4}); pg.goto(base + '/shop/' + biz, wait_until='load')
    inter = {}
    if pg.get_by_role('button', name='Add to basket').count():
        ts = []
        for _ in range(RUNS):
            t = time.time(); pg.get_by_role('button', name='Add to basket').first.click(); pg.wait_for_function("document.getElementById('basket-count') && !document.getElementById('basket-count').hidden"); ts.append((time.time() - t) * 1000)
        inter['add_to_basket_ms_4x_cpu'] = med(ts)
    ts = []
    for q in ['cap', 'syn', 'zzzz', '']:
        t = time.time(); pg.fill('#menu-search', q); pg.wait_for_timeout(0); pg.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))'); ts.append((time.time() - t) * 1000)
    inter['search_filter_ms_4x_cpu'] = med(ts); inter['menu_items_rendered'] = pg.locator('.menu-card').count(); results['interactions'] = inter; print('INTERACTIONS', inter); ctx.close(); browser.close()
json.dump(results, open(os.path.join(out, 'perf.json'), 'w'), indent=1)
