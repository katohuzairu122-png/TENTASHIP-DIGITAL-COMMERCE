"""Shared Playwright steps for the beginner onboarding wizard (sign in, register, add another business). Synthetic data only."""
from playwright.sync_api import expect

def summon(page, name):
    """Click My businesses / Account / Sign out. Inside an open business they are summoned from More; elsewhere the top bar shows them."""
    bar = page.locator('#session-actions')
    nav = page.locator('#simple-nav')
    for _ in range(200):
        if bar.is_visible() or nav.is_visible(): break
        page.wait_for_timeout(100)
    if bar.is_visible():
        bar.get_by_role('button', name=name, exact=True).click(); return
    page.locator('#simple-nav').get_by_role('button', name='More', exact=True).click()
    page.get_by_role('button', name=name, exact=True).click()
def pick(page, group, value):
    page.locator('#choice-%s button[data-v="%s"]' % (group, value)).click()
def finish_business(page, name, activity='products', ownership=None, operating=None, last='Create private business'):
    page.get_by_label('Business name').fill(name); pick(page, 'activity', activity); page.get_by_role('button', name='Continue').click()
    if ownership: pick(page, 'legal', ownership)
    if operating: pick(page, 'operating', operating)
    page.get_by_role('button', name='Continue').click(); expect(page.locator('#wiz-summary')).to_contain_text(name)
    page.get_by_role('button', name=last).click()
def register(page, full_name, email, phone, password, business, activity='products', **kw):
    # EMAIL-01-R02: account first (name, email, password); the first business is a separate step. Where the server has no email provider the holder is signed in at once.
    page.get_by_role('button', name='Create an account').click(); expect(page.locator('#setup-title')).to_have_text('Create your account')
    page.locator('#reg-name').fill(full_name); page.locator('#reg-email').fill(email); page.locator('#reg-password').fill(password)
    page.get_by_role('button', name='Create account', exact=True).click(); expect(page.locator('#setup-title')).to_have_text('Your details', timeout=25000)
    page.locator('#phone').fill(phone); page.get_by_role('button', name='Continue').click(); finish_business(page, business, activity, **kw)
def add_business(page, business, activity='products', **kw):
    if not page.locator('#setup').is_visible():
        add = page.get_by_role('button', name='Add another business')
        if not add.is_visible(): summon(page, 'My businesses')
        add.click()
    expect(page.locator('#setup')).to_be_visible(); finish_business(page, business, activity, **kw)
