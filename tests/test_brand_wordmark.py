"""The shared brand bar shows the parent name in two colours: 'Tenta' in white, 'ship' in the accent colour (Owner request, 2026-12-28)."""
import re, unittest
from pathlib import Path

STATIC = Path(__file__).resolve().parents[1] / 'tcdc' / 'static'
WORD = 'Tenta<span class="tcdc-brand-ship">ship</span>'


class BrandWordmark(unittest.TestCase):
    def test_every_brand_bar_uses_the_two_colour_name(self):
        pages = [p for p in STATIC.glob('*.html') if 'tcdc-brand-parent' in p.read_text()]
        self.assertGreaterEqual(len(pages), 11)
        for p in pages:
            self.assertIn('<span class="tcdc-brand-parent">' + WORD + '</span>', p.read_text(), p.name)
            self.assertNotIn('>Tentaship</span>', p.read_text(), p.name)

    def test_colours(self):
        css = (STATIC / 'storefront.css').read_text()
        self.assertRegex(css, r'\.tcdc-brand-parent\{[^}]*color:#fff')
        self.assertIn('.tcdc-brand-ship{color:var(--r-accent)}', css)
        self.assertEqual(len(re.findall(r'\.tcdc-brand-parent\{[^}]*color:', css)), 1)


if __name__ == '__main__':
    unittest.main()
