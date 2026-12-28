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

    def test_owner_logo_is_the_brand_mark_everywhere(self):
        # Owner-supplied logo (2026-12-28): speech bubble, eight dots and a shopping cart, drawn inline (no new asset).
        pages = [p for p in STATIC.glob('*.html') if 'class="tcdc-brand-mark"' in p.read_text()]
        self.assertGreaterEqual(len(pages), 11)
        for p in pages:
            h = p.read_text()
            svg = re.search(r'<svg[^>]*class="tcdc-brand-mark".*?</svg>', h, re.S).group(0)
            self.assertIn('viewBox="215 210 815 815"', svg, p.name)
            self.assertEqual(svg.count('r="17"'), 8, p.name)          # eight dots
            self.assertIn('#33EDC7', svg, p.name)
            self.assertNotIn('linearGradient', svg, p.name)           # the previous network mark is gone
            self.assertRegex(svg, r'width="36"'); self.assertRegex(svg, r'height="36"')

    def test_app_icons_use_the_owner_logo(self):
        from PIL import Image
        for size in (192, 512):
            im = Image.open(STATIC / f'app-{size}.png').convert('RGB')
            self.assertEqual(im.size, (size, size))
            self.assertTrue(all(abs(a - b) <= 3 for a, b in zip(im.getpixel((2, 2)), (4, 26, 46))))  # dark navy background (resampling tolerance)
            c = size // 2
            self.assertTrue(any(im.getpixel((x, c))[1] > 200 for x in range(size)))  # teal strokes present


if __name__ == '__main__':
    unittest.main()
