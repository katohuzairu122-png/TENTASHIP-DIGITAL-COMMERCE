#!/usr/bin/env python3
"""Business Link R01 acceptance, genuine browsers and synthetic Worker only.
Usage: python3 scripts/business_link_browser.py <fixture-log> <evidence-dir>
Requires existing R02 fixture (approved seed checkout), Playwright and jsqr.
No hosted CI, no deployment, never use live credentials.
"""
import argparse
import base64
import json
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

def read_fixture(path):
    rows = [json.loads(s) for s in Path(path).read_text().splitlines()
            if s.startswith("{")]
    world = next(r for r in rows if "base" in r)
    seeded = next(r for r in rows if "catalogue" in r)
    origin = urlsplit(world["base"])
    if origin.scheme != "http" or origin.hostname != "127.0.0.1" or not origin.port or origin.path or origin.query or origin.fragment or origin.username:
        raise ValueError("Only the local synthetic loopback fixture is allowed")
    if world["email"] != "r02-merchant@example.invalid" or world["password"] != "synthetic-r02-password":
        raise ValueError("Refusing non-synthetic credentials")
    if not re.fullmatch(r"[a-f0-9]{32}", world["business"]):
        raise ValueError("Unexpected synthetic business ID")
    return world, seeded

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("fixture_log")
    ap.add_argument("evidence_dir", type=Path)
    ap.add_argument("--engine", choices=("chromium", "firefox", "webkit"), default="chromium")
    args = ap.parse_args()
    world, seed = read_fixture(args.fixture_log)
    base, biz = world["base"], world["business"]
    public = base + "/b/coffee-house"
    out = args.evidence_dir
    out.mkdir(parents=True, exist_ok=True)
    rows = []
    completed = False
    def check(label, ok):
        rows.append({"check": label, "passed": bool(ok)})
        print(("PASS " if ok else "FAIL ") + label, flush=True)
        if not ok:
            raise AssertionError(label)
    def shot(page, label):
        check(label + " fits viewport", page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
        page.screenshot(path=out / (label + ".png"), full_page=True)
    marker = "Synthetic Business Link announcement"
    status = "#status"
    try:
        with sync_playwright() as p:
            options = {}
            if args.engine == "chromium" and os.environ.get("CHROMIUM_PATH"):
                options["executable_path"] = os.environ["CHROMIUM_PATH"]
            browser = getattr(p, args.engine).launch(**options)
            try:
                context = browser.new_context(viewport={"width":390,"height":844}, locale="en-US", accept_downloads=True)
                merchant = context.new_page()
                errors = []
                merchant.on("pageerror", lambda e: errors.append(str(e)))
                merchant.on("dialog", lambda d: d.accept())
                merchant.goto(base + "/merchant/personal")
                merchant.get_by_label("Email address", exact=True).fill(world["email"])
                merchant.get_by_label("Password", exact=True).fill(world["password"])
                merchant.get_by_role("button", name="Sign in to existing account").click()
                merchant.get_by_role("button", name="Open business").first.click()
                merchant.locator("#simple-nav").get_by_role("button", name="Menu", exact=True).click()
                area = merchant.locator(".business-appearance")
                area.locator("summary").first.click()
                area.get_by_label("Logo", exact=True).select_option(index=1)
                area.get_by_label("Cover image", exact=True).select_option(index=2)
                area.locator("fieldset").first.get_by_role("checkbox").first.check()
                # Table-code ordering is an explicit owner opt-in carried in the published design; it is off unless ticked.
                table_opt = area.get_by_label("Let customers order from table codes. Off unless you turn it on.")
                check("Table ordering is off by default", not table_opt.is_checked())
                table_opt.check()
                area.get_by_text("Business updates", exact=True).click()
                area.get_by_label("Title", exact=True).first.fill(marker)
                area.get_by_label("Update text", exact=True).first.fill("New synthetic products, today.")
                shot(merchant, "merchant-appearance-mobile")
                area.get_by_role("button", name="Save appearance draft").click()
                expect(merchant.locator(status)).to_contain_text("Appearance draft saved", timeout=20000)
                guest = browser.new_context()
                pg = guest.new_page()
                pg.goto(public)
                check("Draft update is absent from public alias", pg.get_by_text(marker, exact=True).count() == 0)
                area.locator("summary").first.click()
                area.get_by_role("button", name="Preview saved draft").click()
                frame = merchant.frame_locator(".preview-frame")
                expect(frame.get_by_text(marker, exact=True)).to_be_visible(timeout=15000)
                shot(merchant, "merchant-private-preview")
                merchant.locator(".quick-actions").get_by_role("button", name=re.compile("Update menu with latest changes|Publish menu")).click()
                expect(merchant.locator(status)).to_contain_text("Menu published", timeout=20000)
                pg.reload()
                expect(pg.get_by_text(marker, exact=True)).to_be_visible()
                check("Publication exposes branding and update in one storefront", pg.locator("img.business-cover").count() == 1 and pg.locator("img.store-logo").count() == 1)
                # R02: standalone logo upload stays a private draft; anonymous follow; aggregate count for the owner.
                live_logo = pg.locator("img.store-logo").get_attribute("src")
                area.locator("summary").first.click()
                area.locator("input[type=file]").first.set_input_files(str(Path(__file__).resolve().parent / "r02" / "images" / "cake.png"))
                area.get_by_text("Upload a logo", exact=True).click()
                expect(merchant.locator(status)).to_contain_text("Image saved as a private draft", timeout=20000)
                pg.reload()
                check("Uploaded logo stays private until the menu is published", pg.locator("img.store-logo").get_attribute("src") == live_logo)
                # Hardening: no storage, no follow (a record nobody could remove is never created)
                blocked = guest.new_page()
                blocked.add_init_script("Storage.prototype.setItem=function(){throw new Error('blocked')}")
                sent = []
                blocked.on("request", lambda r: sent.append(r.url) if r.method == "POST" and "/public/followers" in r.url else None)
                blocked.goto(pg.url)
                blocked.locator("#open-details").click()
                blocked.get_by_role("button", name="Follow this business").click()
                expect(blocked.get_by_text("This browser cannot save your choice, so following is not available here.")).to_be_visible(timeout=15000)
                check("Follow is refused, and nothing is sent, when the browser cannot keep the key", len(sent) == 0)
                blocked.close()
                # Hardening: an interrupted request keeps the same key; the retry is accepted once
                bodies = []
                def follow_route(route):
                    r = route.request
                    if r.method == "POST":
                        bodies.append(r.post_data)
                        if len(bodies) == 1:
                            route.abort()
                            return
                    route.continue_()
                pg.route("**/api/v1/public/followers", follow_route)
                pg.locator("#open-details").click()
                pg.get_by_role("button", name="Follow this business").click()
                expect(pg.get_by_text("This could not be saved. Try again.")).to_be_visible(timeout=15000)
                pg.get_by_role("button", name="Follow this business").click()
                expect(pg.get_by_text("You now follow this business on this browser.")).to_be_visible(timeout=15000)
                check("An interrupted follow retries with the same key", len(bodies) == 2 and json.loads(bodies[0])["key"] == json.loads(bodies[1])["key"])
                pg.unroute("**/api/v1/public/followers", follow_route)
                pg.reload()
                pg.locator("#open-details").click()
                expect(pg.get_by_role("button", name="Following. Tap to stop")).to_be_enabled(timeout=15000)
                check("Follow persists in this browser only", pg.get_by_role("button", name="Following. Tap to stop").count() == 1)
                guest.close()

                q = merchant.locator(".marketing-qr")
                q.locator("summary").click()
                for kind,label in (("product","Synthetic product QR"),("table","Synthetic table QR")):
                    q.get_by_label("QR type").select_option(kind)
                    q.get_by_label("Public QR label").fill(label)
                    q.get_by_role("button", name="Create QR code").click()
                    expect(merchant.locator(status)).to_contain_text("QR code created", timeout=20000)
                    expect(q.locator("article").filter(has_text=label)).to_be_visible()
                product = q.locator("article").filter(has_text="Synthetic product QR")
                table = q.locator("article").filter(has_text="Synthetic table QR")
                product.get_by_role("button", name="Preview QR").click()
                expect(product.locator("canvas")).to_be_visible()
                # Independently decode actual painted pixels. No synthetic matrix.
                jsqr = Path("node_modules/jsqr/dist/jsQR.js")
                decoder = context.new_page()
                decoder.goto("about:blank")
                # The decoder runs on an isolated blank page, not the product CSP origin.
                decoder.add_script_tag(content=jsqr.read_text())
                def decode(data_url):
                    return decoder.evaluate("""async url=>{const im=new Image();im.src=url;await im.decode();const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const x=c.getContext('2d');x.drawImage(im,0,0);const i=x.getImageData(0,0,c.width,c.height);return jsQR(i.data,i.width,i.height)?.data||null}""",data_url)
                dest = decode(product.locator("canvas").evaluate("c=>c.toDataURL('image/png')"))
                check("Product QR canvas decodes to local public destination", bool(dest and re.fullmatch(re.escape(base)+r"/q/[a-f0-9]{32}",dest)))
                with merchant.expect_download() as dl_info:
                    product.get_by_role("button", name="Download PNG").click()
                png = dl_info.value
                png.save_as(out / "product-qr.png")
                png_bytes = (out / "product-qr.png").read_bytes()
                check("QR PNG artifact is actual PNG", png_bytes.startswith(b"\x89PNG\r\n\x1a\n"))
                check("Downloaded PNG independently decodes to same destination", decode("data:image/png;base64,"+base64.b64encode(png_bytes).decode("ascii"))==dest)
                table.get_by_role("button", name="Preview QR").click()
                expect(table.locator("canvas")).to_be_visible()
                table_dest = decode(table.locator("canvas").evaluate("c=>c.toDataURL('image/png')"))
                check("Table QR canvas decodes to a local table destination", bool(table_dest and re.fullmatch(re.escape(base)+r"/q/[a-f0-9]{32}",table_dest)))
                decoder.close()
                product.get_by_label("Include in print pack").check()
                table.get_by_label("Include in print pack").check()
                with merchant.expect_download() as pdf_info:
                    q.get_by_role("button", name="Download PDF print pack").click()
                pdf_info.value.save_as(out / "two-code-print-pack.pdf")
                pdf = (out / "two-code-print-pack.pdf").read_bytes()
                check("QR print pack has two PDF pages", pdf.startswith(b"%PDF-1.4") and re.search(rb"/Count\s+2\b",pdf) is not None)
                shot(merchant,"merchant-qr-mobile")
                merchant.set_viewport_size({"width":1280,"height":900})
                shot(merchant,"merchant-qr-desktop")
                raw = browser.new_context()
                scan = raw.new_page()
                scan.goto(dest)
                item = scan.get_by_role("link", name="View item and order")
                expect(item).to_be_visible()
                item.click()
                check("Product QR reaches existing express item", re.search(r"/shop/[a-f0-9]{32}/item/[a-f0-9]{32}$",scan.url) is not None)
                raw.close()
                # Table-code ordering journey: menu -> basket -> review (nothing submitted) -> explicit consent -> existing order engine -> table kept in the receipt.
                tctx = browser.new_context(viewport={"width":390,"height":844}, accept_downloads=True)
                tp = tctx.new_page(); t_errors = []
                tp.on("pageerror", lambda e: t_errors.append(str(e) + " @ " + tp.url + " " + str(getattr(e, "stack", ""))[:300]))
                tp.goto(table_dest); tp.wait_for_selector(".menu-card")
                tp.locator("[data-act=add]").first.click()
                tp.goto(table_dest + "/checkout")
                check("Table checkout shows the table context before anything is sent", "Synthetic table QR" in tp.locator("#table-context").inner_text())
                check("Table checkout offers no delivery", tp.locator("#checkout-mode option").count() == 1 and tp.locator("#delivery-destination[type=hidden]").count() == 1)
                tp.click("#estimate"); tp.wait_for_selector("#estimate-result h3", timeout=15000)
                check("Review shows the server total and the table", "Synthetic table QR" in tp.locator("#estimate-result").inner_text())
                check("Nothing is submitted by reviewing", tp.locator("#order-confirmation-link").count() == 0)
                tp.click("#submit-order")
                expect(tp.locator("#order-status")).to_contain_text("Please tick the box", timeout=8000)
                check("Placing the order needs the explicit consent box", tp.locator("#order-confirmation-link").count() == 0)
                tp.fill("#customer-name", "Synthetic Customer"); tp.fill("#customer-phone", "+256700000000"); tp.check("#checkout-consent")
                tp.click("#submit-order"); tp.wait_for_selector("#order-confirmation-link", timeout=15000)
                check("Confirmation keeps the table", "Synthetic table QR" in tp.locator("#order-status").inner_text())
                check("Back to menu returns to the table menu", tp.locator("#order-back-link").get_attribute("href") == "/q/" + table_dest.rsplit("/", 1)[1])
                tp.locator("#order-confirmation-link").click(); tp.wait_for_url("**/track-order")
                tp.locator("#receipt-btn").click()
                expect(tp.locator("#rc-kv")).to_contain_text("Synthetic table QR", timeout=15000)
                check("Receipt shows the table and no verified payment", "Synthetic table QR" in tp.locator("#rc-kv").inner_text() and "not verified" in tp.locator("#rc-kv").inner_text())
                print("TABLE_ERRORS", t_errors, flush=True)
                check("Table journey has no uncaught script errors", not t_errors)
                tctx.close()
                for lang, direction in (("fr", "ltr"), ("ar", "rtl")):
                    lc = browser.new_context(viewport={"width":390,"height":844}, locale=lang)
                    lc.add_init_script("try{localStorage.setItem('tcdc.locale','%s')}catch(e){}" % lang)
                    lp = lc.new_page(); l_errors = []
                    lp.on("pageerror", lambda e: l_errors.append(str(e)))
                    lp.goto(table_dest + "/checkout"); lp.wait_for_selector("#table-context"); lp.wait_for_timeout(400)
                    check(f"{lang} table checkout: direction", lp.locator("html").get_attribute("dir") == direction)
                    check(f"{lang} table checkout: fixed text is translated", "Table:" not in lp.locator("#table-context span").first.inner_text() and "I pay cash" not in lp.locator("#checkout-mode").inner_text())
                    check(f"{lang} table checkout: merchant text is not translated", "Synthetic table QR" in lp.locator("#table-context").inner_text())
                    check(f"{lang} table checkout: fits the viewport", lp.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
                    check(f"{lang} table checkout: controls are labelled", lp.locator("#customer-name").get_attribute("id") == "customer-name" and lp.locator("label[for=customer-name]").count() == 1 and lp.locator("label[for=checkout-mode]").count() == 1)
                    check(f"{lang} table checkout: no uncaught script errors", not l_errors)
                    shot(lp, f"table-checkout-{lang}")
                    lc.close()
                product.get_by_role("button", name="Disable QR").click()
                expect(merchant.locator(status)).to_contain_text("QR code updated", timeout=20000)
                response = merchant.request.get(dest)
                check("Disabled QR no longer publicly resolves", response.status == 404)
                expect(merchant.get_by_text("Business insights", exact=True)).to_be_visible()
                merchant.get_by_text("Business insights", exact=True).click()
                expect(merchant.get_by_text(re.compile(r"QR requests:"))).to_be_visible()
                check("Insights show the anonymous follower count", merchant.get_by_text("Active followers: 1", exact=True).count() == 1)
                shot(merchant,"merchant-insights-desktop")
                check("Merchant page has no uncaught script errors", not errors)
                context.close()
                for lang in ("en","fr","ar"):
                    for width in (320,390,768,1280):
                        for color in ("light","dark"):
                            ctx=browser.new_context(viewport={"width":width,"height":844 if width<768 else 900},locale=lang,color_scheme=color)
                            ctx.add_init_script("localStorage.setItem('tcdc.locale', "+json.dumps(lang)+")")
                            page=ctx.new_page()
                            page_errors=[]
                            page.on("pageerror", lambda e:page_errors.append(str(e)))
                            page.goto(public,wait_until="load")
                            expect(page.locator("html")).to_have_attribute("lang",lang)
                            check(f"{lang}-{width}-{color}: direction", page.locator("html").get_attribute("dir")==("rtl" if lang=="ar" else "ltr"))
                            tabs=page.locator(".business-tabs a")
                            check(f"{lang}-{width}-{color}: all four published sections", tabs.count()==4 and all(page.locator(t.get_attribute("href")).count()==1 for t in tabs.all()))
                            if lang!="en":
                                check(f"{lang}-{width}-{color}: localized navigation", all(x != y for x,y in zip(tabs.all_text_contents(),["Shop","About","Gallery","Updates"])))
                            # Wait for actual image pixels, including the lazy gallery.
                            page.locator("#business-gallery").scroll_into_view_if_needed()
                            expect(page.locator("#business-gallery img").first).to_be_visible()
                            page.wait_for_function("Array.from(document.querySelectorAll('img.business-cover,img.store-logo,#business-gallery img')).every(i=>i.complete&&i.naturalWidth>0)")
                            page.evaluate("scrollTo(0,0)")
                            shot(page,f"business-link-{lang}-{width}-{color}")
                            check(f"{lang}-{width}-{color}: no uncaught script errors",not page_errors)
                            ctx.close()
                completed = True
            finally:
                browser.close()
    finally:
        (out/"results.json").write_text(json.dumps({"engine":args.engine,"scope":"synthetic loopback only","completed":completed,"checks":rows,"passed":sum(r["passed"] for r in rows),"failed":sum(not r["passed"] for r in rows)},indent=2)+"\n")
    print("Acceptance checks completed; human side-by-side comparison remains required.")

if __name__ == "__main__":
    main()
