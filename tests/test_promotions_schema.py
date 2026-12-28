"""TCDC-PROMO-P1: schema-level guarantees of migration 0048 (platform promotions). No application code is involved."""
import glob, sqlite3, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def db():
    c = sqlite3.connect(':memory:'); c.execute('PRAGMA foreign_keys=ON')
    for f in sorted(glob.glob(str(ROOT / 'migrations' / '*.sql'))): c.executescript(open(f).read())
    c.execute("INSERT INTO institutional_accounts(id,email,label,role,state,password_hash,revision,created_at) VALUES('a1','x@example.test','Op','operator','pending_mfa','h',1,1)")
    return c


def media(c, i, kind='image'):
    video = kind == 'video'
    c.execute('INSERT INTO promotion_media VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', (f'{i:032x}', kind, 'video/mp4' if video else 'image/png', 1000, 'a' * 64, f'{i:064x}', 1280, 720, 21000 if video else None, 'Alt text', 'a1', 1))
    return f'{i:032x}'


def promo(c, i, m, state='draft', poster=None, target='/discover', **kw):
    c.execute('INSERT INTO promotions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (f'{i:032x}', kw.get('title', 'T'), 'Body', 'Open', target, m, poster, 1, state, 1, 'a1', 1, 1, 1 if state == 'published' else None))
    return f'{i:032x}'


class PromotionSchema(unittest.TestCase):
    def test_target_must_be_an_internal_path(self):
        c = db(); m = media(c, 1)
        for i, bad in enumerate(['https://evil.test/x', '//evil.test', 'discover', '/a:b', '/\\evil.test', '/a b', 'javascript:alert(1)', ''], 10):
            with self.assertRaises(sqlite3.IntegrityError, msg=bad): promo(c, i, m, target=bad)
        promo(c, 99, m, target='/shop/abc?x=1')

    def test_at_most_five_live_at_once_for_insert_and_publish(self):
        c = db(); m = media(c, 1)
        for i in range(5): promo(c, i + 10, m, 'published')
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'live limit'): promo(c, 30, m, 'published')
        d = promo(c, 31, m)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'live limit'): c.execute("UPDATE promotions SET state='published',published_at=2,revision=2 WHERE id=?", (d,))
        c.execute("UPDATE promotions SET state='draft',published_at=NULL,revision=2 WHERE id=?", (f'{10:032x}',))
        c.execute("UPDATE promotions SET state='published',published_at=2,revision=2 WHERE id=?", (d,))

    def test_video_requires_an_image_poster_and_image_forbids_one(self):
        c = db(); v = media(c, 1, 'video'); i = media(c, 2)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'poster'): promo(c, 10, v)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'poster'): promo(c, 11, v, poster=v)
        promo(c, 12, v, poster=i)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'video only'): promo(c, 13, i, poster=i)

    def test_media_constraints_and_immutability(self):
        c = db(); m = media(c, 1)
        with self.assertRaises(sqlite3.IntegrityError): c.execute('INSERT INTO promotion_media VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', ('2' * 32, 'video', 'video/mp4', 1000, 'a' * 64, '2' * 64, 1, 1, 40000, 'x', 'a1', 1))  # over 30 s
        with self.assertRaises(sqlite3.IntegrityError): c.execute('INSERT INTO promotion_media VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', ('3' * 32, 'image', 'image/png', 2097153, 'a' * 64, '3' * 64, 1, 1, None, 'x', 'a1', 1))  # over 2 MB
        with self.assertRaises(sqlite3.IntegrityError): c.execute('INSERT INTO promotion_media VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', ('4' * 32, 'image', 'video/mp4', 10, 'a' * 64, '4' * 64, 1, 1, None, 'x', 'a1', 1))  # kind/type mismatch
        with self.assertRaises(sqlite3.IntegrityError): c.execute('INSERT INTO promotion_media VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', ('5' * 32, 'image', 'image/png', 10, 'a' * 64, '5' * 64, 1, 1, None, '', 'a1', 1))  # alt text required
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'immutable'): c.execute("UPDATE promotion_media SET alt_text='y' WHERE id=?", (m,))
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'retained'): c.execute('DELETE FROM promotion_media WHERE id=?', (m,))

    def test_lifecycle_rules_revision_archive_delete_and_events(self):
        c = db(); m = media(c, 1); p = promo(c, 10, m)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'advance by one'): c.execute("UPDATE promotions SET title='Z' WHERE id=?", (p,))
        c.execute("UPDATE promotions SET state='archived',revision=2 WHERE id=?", (p,))
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'final'): c.execute("UPDATE promotions SET title='Z',revision=3 WHERE id=?", (p,))
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'retained'): c.execute('DELETE FROM promotions WHERE id=?', (p,))
        c.execute("INSERT INTO promotion_events VALUES('e'||substr('0000000000000000000000000000000',1,31),?,'create',1,'a1',1)", (p,))
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'append-only'): c.execute("UPDATE promotion_events SET action='edit'")
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'append-only'): c.execute('DELETE FROM promotion_events')

    def test_published_needs_a_timestamp_and_unknown_actor_is_rejected(self):
        c = db(); m = media(c, 1)
        with self.assertRaises(sqlite3.IntegrityError): c.execute("INSERT INTO promotions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)", ('9' * 32, 'T', '', 'Go', '/discover', m, None, 1, 'published', 1, 'a1', 1, 1, None))
        with self.assertRaises(sqlite3.IntegrityError): c.execute('INSERT INTO promotion_media VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', ('6' * 32, 'image', 'image/png', 10, 'a' * 64, '6' * 64, 1, 1, None, 'x', 'nobody', 1))

    def test_migration_is_additive_only(self):
        import re
        sql = (ROOT / 'migrations' / '0048_promotions.sql').read_text()
        self.assertEqual(re.findall(r'(?im)^\s*(DROP|ALTER|UPDATE|DELETE|INSERT)\b', sql), [])  # only CREATE statements start a line


if __name__ == '__main__':
    unittest.main()
