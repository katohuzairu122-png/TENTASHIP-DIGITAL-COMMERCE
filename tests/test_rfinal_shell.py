"""TCDC-UAT-01/02-RFINAL static guards: no dead Advanced Console link, one shared customer shell, asset registered in the Worker allow-list."""
import re, unittest
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent; STATIC = ROOT / 'tcdc' / 'static'
class RfinalShell(unittest.TestCase):
    def test_merchant_workspace_has_no_dead_console_link(self):
        for name in ('pcom-identity.js', 'pcom-identity.html'):
            text = (STATIC / name).read_text(encoding='utf-8')
            self.assertNotIn("a.href='/merchant'", text, name)
            self.assertNotIn('href="/merchant/personal" data-i18n="shell.advancedConsole', text, name)
            self.assertNotIn("L('Advanced console (separate sign-in)')", text, name)
    def test_customer_pages_share_one_shell(self):
        for name in ('discovery', 'track', 'finance', 'requests', 'pcom-identity'):
            html = (STATIC / (name + '.html')).read_text(encoding='utf-8')
            self.assertIn('/assets/customer-shell.js', html, name)
            self.assertIsNone(re.search(r'<nav[^>]*class="dsc-nav', html), name)
    def test_shell_destinations_and_registration(self):
        js = (STATIC / 'customer-shell.js').read_text(encoding='utf-8')
        for dest in ("'/discover'", "'/discover#discover'", "'/track-order'", "'/track-request'", "'/merchant/personal'"):
            self.assertIn(dest, js)
        self.assertNotIn('fetch(', js); self.assertNotIn('localStorage', js)
        self.assertIn("'customer-shell.js'", (ROOT / 'cloudflare' / 'worker.mjs').read_text(encoding='utf-8'))
        self.assertIn("/assets/customer-shell.js", (ROOT / 'cloudflare' / 'rehearsal' / 'application-core-d1.mjs').read_text(encoding='utf-8'))
    def test_merchant_nav_is_capability_adaptive(self):
        js = (STATIC / 'pcom-identity.js').read_text(encoding='utf-8')
        self.assertIn("...(prod?[['orders'", js); self.assertIn("...(svc?[['appointments'", js)
        self.assertNotIn("go(L('Appointments'),'appointments')", js)
if __name__ == '__main__': unittest.main()
