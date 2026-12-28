"""TCDC-UAT-FINAL-R01 static regression guards (real-browser behaviour is in scripts/uat_final_browser.py)."""
import pathlib, re, unittest
S = pathlib.Path(__file__).resolve().parents[1] / 'tcdc' / 'static'
PAGES = ['discovery', 'track', 'requests', 'finance']

class UatFinalR01(unittest.TestCase):
    def test_brand_mark_has_intrinsic_size_so_unstyled_pages_cannot_show_a_huge_logo(self):
        for f in S.glob('*.html'):
            for tag in re.findall(r'<svg[^>]*class="tcdc-brand-mark"[^>]*>', f.read_text()):
                self.assertRegex(tag, r'width="\d+"', f.name); self.assertRegex(tag, r'height="\d+"', f.name)

    def test_discovery_uses_the_shared_brand_bar_not_a_separate_text_logo(self):
        h = (S / 'discovery.html').read_text()
        self.assertIn('tcdc-brandbar', h); self.assertNotIn('dsc-logo', h)

    def test_private_fields_are_not_credential_fields(self):
        for p in ['track', 'requests']:
            h = (S / f'{p}.html').read_text()
            for i in ['reference', 'secret']:
                tag = re.search(rf'<input id="{i}"[^>]*>', h).group(0)
                for need in ['autocomplete="off"', 'spellcheck="false"', 'autocapitalize="off"', 'data-private-field', 'data-lpignore', 'pattern="']:
                    self.assertIn(need, tag, f'{p}:{i}:{need}')
                self.assertNotIn('readonly', tag, 'readonly breaks assistive input and automation')
                self.assertNotRegex(tag, r'name="(user|username|email|password)"')
            self.assertIn('type="password"', re.search(r'<input id="secret"[^>]*>', h).group(0))

    def test_private_key_never_goes_in_a_url(self):
        for p in ['track', 'requests']:
            js = (S / f'{p}.js').read_text()
            self.assertNotRegex(js, r"location\.(href|search|hash)\s*=.*secret|\?secret=|history\.(push|replace)State[^;]*secret")

    def test_environment_wording_is_relabelled_by_the_worker_not_hard_coded_in_production_paths(self):
        w = (pathlib.Path(__file__).resolve().parents[1] / 'cloudflare' / 'worker.mjs').read_text()
        self.assertIn('relabelStatic', w); self.assertIn('environmentOf(env)', w)

if __name__ == '__main__':
    unittest.main()


class WorkerServedPagesShareBrand(unittest.TestCase):
    """MIGRATION-R01 correction 4: every HTML page the Worker serves carries the shared brand bar and the install metadata."""
    def test_every_worker_served_page_has_brand_bar_and_manifest(self):
        import re, pathlib
        root = pathlib.Path(__file__).resolve().parent.parent
        worker = (root / 'cloudflare' / 'worker.mjs').read_text()
        allowed = set(re.findall(r"'([\w.-]+\.html)'", re.search(r"const allowed=new Set\(\[(.*?)\]\)", worker, re.S).group(1)))
        self.assertTrue(allowed)
        for name in sorted(allowed):
            h = (root / 'tcdc' / 'static' / name).read_text()
            self.assertIn('tcdc-brandbar', h, name)
            if 'tcdc-institutional' not in h:  # installable app is for customers and merchants, not the administrator console
                self.assertIn('rel="manifest"', h, name)
            self.assertIn('Tentaship Commerce', h, name)
            self.assertIn('tcdc-brand-environment', h, name)  # stripped for production by the Worker, never hand-removed
