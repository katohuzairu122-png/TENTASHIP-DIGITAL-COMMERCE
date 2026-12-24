"""Shared Playwright steps for the beginner onboarding wizard (sign in, register, add another business). Synthetic data only."""
from playwright.sync_api import expect
def pick(page, group, value):
    page.locator('#choice-%s button[data-v="%s"]' % (group, value)).click()
def finish_business(page, name, activity='products', ownership=None, operating=None, last='Create private business'):
    page.get_by_label('Business name').fill(name); pick(page, 'activity', activity); page.get_by_role('button', name='Continue').click()
    if ownership: pick(page, 'legal', ownership)
    if operating: pick(page, 'operating', operating)
    page.get_by_role('button', name='Continue').click(); expect(page.locator('#wiz-summary')).to_contain_text(name)
    page.get_by_role('button', name=last).click()
def register(page, full_name, email, phone, password, business, activity='products', **kw):
    page.get_by_role('button', name='Create an account').click(); expect(page.locator('#setup-title')).to_have_text('Create your account')
    page.get_by_label('Full name').fill(full_name); page.get_by_label('Your email address').fill(email); page.get_by_label('Phone number').fill(phone); page.get_by_label('Choose a password').fill(password)
    page.get_by_role('button', name='Continue').click(); finish_business(page, business, activity, last='Create account and private business', **kw)
def add_business(page, business, activity='products', **kw):
    if not page.locator('#setup').is_visible():
        add = page.get_by_role('button', name='Add another business')
        if not add.is_visible(): page.get_by_role('button', name='My businesses', exact=True).click()
        add.click()
    expect(page.locator('#setup')).to_be_visible(); finish_business(page, business, activity, **kw)
