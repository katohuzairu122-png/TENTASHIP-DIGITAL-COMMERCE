"""TCDC: approved email contact remains separate from authenticated cases and outbound mail."""
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

class HelpContactParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_contact = False
        self.contact = []
        self.contact_links = []
        self.all_mailto = []
        self.draft_banner = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if attrs.get('id') == 'draft-banner':
            self.draft_banner = True
        if tag == 'section' and attrs.get('id') == 'contact':
            self.in_contact = True
        if tag == 'a':
            href = attrs.get('href', '')
            if href.startswith('mailto:'):
                self.all_mailto.append(href)
            if self.in_contact:
                self.contact_links.append(href)

    def handle_endtag(self, tag):
        if tag == 'section' and self.in_contact:
            self.in_contact = False

    def handle_data(self, data):
        if self.in_contact:
            self.contact.append(data)

class TestSupportContact(unittest.TestCase):
    def setUp(self):
        self.html = (ROOT / 'tcdc/static/help.html').read_text(encoding='utf-8')
        self.parser = HelpContactParser()
        self.parser.feed(self.html)

    def test_only_public_alias_is_published(self):
        self.assertEqual(self.parser.contact_links, ['mailto:support@tentaship.uk'])
        self.assertEqual(self.parser.all_mailto, ['mailto:support@tentaship.uk'])
        self.assertNotIn('@gmail.com', self.html.lower())

    def test_in_app_cases_and_sensitive_data_warning_remain(self):
        text = ' '.join(self.parser.contact)
        self.assertIn('Open a case or report', text)
        self.assertIn('passwords', text)
        self.assertIn('private tracking or case keys', text)
        self.assertIn('payment card details', text)
        self.assertIn('id="f-case"', self.html)
        self.assertTrue(self.parser.draft_banner)

if __name__ == '__main__':
    unittest.main()
