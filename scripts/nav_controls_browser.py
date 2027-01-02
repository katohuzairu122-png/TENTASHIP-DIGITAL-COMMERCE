#!/usr/bin/env python3
"""Account controls (My businesses / Account settings / Sign out) are summoned from More inside a business.
Real browser (chromium|firefox|webkit), disposable synthetic R02 Worker only. Usage: nav_controls_browser.py <fixture-log> <evidence-dir> [--engine E]"""
import argparse, json, os, re, sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

ap = argparse.ArgumentParser(); ap.add_argument("log"); ap.add_argument("out", type=Path); ap.add_argument("--engine", default="chromium")
a = ap.parse_args(); a.out.mkdir(parents=True, exist_ok=True)
world = next(json.loads(s) for s in Path(a.log).read_text().splitlines() if s.startswith("{") and '"base"' in s)
u = urlsplit(world["base"])
if u.hostname != "127.0.0.1" or world["email"] != "r02-merchant@example.invalid": sys.exit("Refusing non-synthetic fixture")
VIEWPORTS = [(1280, 800, "desktop"), (768, 1024, "tablet"), (390, 844, "mobile")]
n_pass = 0
def check(label, ok):
    global n_pass
    print(("PASS " if ok else "FAIL ") + label, flush=True)
    if not ok: raise AssertionError(label)
    n_pass += 1
def fits(p): return p.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")
def settle(p):
    for _ in range(200):
        if p.locator("#profile-list").is_visible() or p.locator("#simple-nav").is_visible(): return
        p.wait_for_timeout(100)
    raise AssertionError("workspace did not appear")
def to_list(p):
    if p.locator("#profile-list").is_visible(): return
    p.locator("#simple-nav button").last.click()
    p.locator("#simple-workspace .settings-group[role=group]").last.locator("button.r02-row").nth(0).click()
    expect(p.locator("#profile-list")).to_be_visible(timeout=15000)
with sync_playwright() as pw:
    opts = {"executable_path": os.environ["CHROMIUM_PATH"]} if a.engine == "chromium" and os.environ.get("CHROMIUM_PATH") else {}
    br = getattr(pw, a.engine).launch(**opts)
    ctx = br.new_context(viewport={"width": 1280, "height": 800}); page = ctx.new_page(); errors = []
    page.on("pageerror", lambda e: errors.append(str(e))); page.on("dialog", lambda d: d.accept())
    page.goto(world["base"] + "/merchant/personal")
    page.get_by_label("Email address", exact=True).fill(world["email"]); page.get_by_label("Password", exact=True).fill(world["password"])
    page.get_by_role("button", name="Sign in to existing account").click(); settle(page)
    for loc in ("en", "fr", "ar"):
        for w, h, label in VIEWPORTS:
            tag = "%s %s" % (loc, label)
            page.set_viewport_size({"width": w, "height": h}); page.evaluate("l=>localStorage.setItem('tcdc.locale',l)", loc)
            page.reload(); settle(page)
            check(tag + ": direction", page.evaluate("document.documentElement.dir") == ("rtl" if loc == "ar" else "ltr"))
            to_list(page)
            check(tag + ": bar shows Account and Sign out on the list", page.locator("#open-account").is_visible() and page.locator("#sign-out").is_visible())
            check(tag + ": no self-link on the list", page.locator("#back-profiles").is_hidden())
            page.locator("#profile-list article.business-card").first.locator("button").first.click()
            expect(page.locator("#simple-nav")).to_be_visible(timeout=15000)
            check(tag + ": bar hidden inside a business", page.locator("#session-actions").is_hidden())
            page.locator("#simple-nav button").last.click()
            rows = page.locator("#simple-workspace .settings-group[role=group]").last.locator("button.r02-row")
            check(tag + ": three account rows under More", rows.count() == 3)
            check(tag + ": More fits the viewport", fits(page))
            page.screenshot(path=str(a.out / ("nav-more-%s-%s-%s.png" % (loc, label, a.engine))))
            rows.nth(1).click(); expect(page.locator("#account-security")).to_be_visible(timeout=15000)
            check(tag + ": account screen shows the bar with My businesses and Sign out", page.locator("#back-profiles").is_visible() and page.locator("#sign-out").is_visible())
            check(tag + ": account screen fits the viewport", fits(page))
            page.locator("#back-profiles").click(); expect(page.locator("#profile-list")).to_be_visible()
    # sign out through More, double activation, reload must not resume
    page.set_viewport_size({"width": 390, "height": 844}); page.evaluate("l=>localStorage.setItem('tcdc.locale',l)", "en"); page.reload(); settle(page); to_list(page)
    page.locator("#profile-list article.business-card").first.locator("button").first.click(); expect(page.locator("#simple-nav")).to_be_visible(timeout=15000)
    page.locator("#simple-nav button").last.click()
    page.locator("#simple-workspace button.r02-row", has_text=re.compile(r"^Sign out$")).dblclick()
    expect(page.locator("#access")).to_be_visible(timeout=15000); check("sign-out via More shows sign-in", True)
    page.reload(); page.wait_for_timeout(1500)
    check("reload after sign-out does not resume the session", page.locator("#access").is_visible())
    check("no uncaught script errors", errors == [])
    br.close()
print("PASS-COUNT %d (%s)" % (n_pass, a.engine))
