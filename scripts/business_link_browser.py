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
                area.get_by_role("button", name="Upload a logo").click()
                expect(merchant.locator(status)).to_contain_text("Image saved as a private draft", timeout=20000)
                pg.reload()
                check("Uploaded logo stays private until the menu is published", pg.locator("img.store-logo").get_attribute("src") == live_logo)
                pg.locator("#open-details").click()
                pg.get_by_role("button", name="Follow this business").click()
                expect(pg.get_by_text("You now follow this business on this browser.")).to_be_visible(timeout=15000)
                pg.reload()
                pg.locator("#open-details").click()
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
                product.get_by_role("button", name="Disable QR").click()
                expect(merchant.locator(status)).to_contain_text("QR code updated", timeout=20000)
                response = merchant.request.get(dest)
                check("Disabled QR no longer publicly resolves", response.status == 404)
                expect(merchant.get_by_text("Business insights", exact=True)).to_be_visible()
                merchant.get_by_text("Business insights", exact=True).click()
                expect(merchant.get_by_text(re.compile(r"QR requests:"))).to_be_visible()
                check("Insights show the anonymous follower count", merchant.get_by_text("Followers: 1", exact=True).count() == 1)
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
