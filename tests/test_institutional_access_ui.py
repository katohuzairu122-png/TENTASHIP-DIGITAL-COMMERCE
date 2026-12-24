"""Static guards for the institutional administrator access interface (no real-browser claim; see scripts/admin_access_acceptance.py)."""
import re
import unittest
from pathlib import Path

S = Path('tcdc/static')


class InstitutionalAccessUi(unittest.TestCase):
    def test_platform_page_has_activation_authenticator_and_reset_flows(self):
        h = (S / 'platform.html').read_text()
        for needle in ('id="activate-form"', 'id="mfa-start-form"', 'id="mfa-confirm-form"', 'id="tab-reset"', 'id="authority-enable"', 'Sign in with MFA'):
            self.assertIn(needle, h)
        self.assertEqual(h.count('<h1'), 1)

    def test_legacy_access_hidden_by_default_on_both_pages(self):
        for name in ('platform.html', 'governance.html'):
            self.assertRegex((S / name).read_text(), r'<details id="legacy-access" hidden>')

    def test_no_raw_error_code_reaches_the_status_line_on_login(self):
        for name in ('platform.js', 'governance.js'):
            js = (S / name).read_text()
            self.assertIn('function friendly(', js)
            self.assertNotIn("$('status').textContent=err.message", js)
        self.assertNotIn("Named authority has not been enabled in this synthetic workspace", (S / 'platform.js').read_text())

    def test_no_default_credentials_or_secrets_in_admin_tool(self):
        for f in Path('scripts/staging-exec-admin').glob('*'):
            t = f.read_text()
            self.assertIsNone(re.search(r'password\s*=\s*["\'][^"\']{6,}', t), f.name)
        self.assertIn('Type %s' % '$2', Path('scripts/staging-exec-admin/lib.sh').read_text())

    def test_credentials_never_enter_urls_or_storage(self):
        js = (S / 'platform.js').read_text()
        self.assertNotRegex(js, r'localStorage|sessionStorage|location\.(search|href)\s*=')


if __name__ == '__main__':
    unittest.main()
