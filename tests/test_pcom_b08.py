import hashlib, json, secrets, sqlite3, tempfile, unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from tcdc.backup import snapshot,rehearse,sha
from tcdc.config import Config
from tcdc.db import connect,migrate,restore_quarantined
from tcdc.release import schema_ready,preflight
from tcdc.app import create_app
from tcdc.staging import initialize,checked_config
from tcdc.pcom_acceptance import assess,CHECKS
from tcdc.commerce_integrity import SQL as COMMERCE_CHECKS
from tcdc.orders import Orders,token
from tcdc.pcom_checkout import Checkout
from tcdc.pcom_operations import Operations
from tcdc.identity import Fault
import test_pcom_b05 as base

class AcceptanceTests(unittest.TestCase):
    setUp=base.CheckoutTests.setUp
    seed=base.CheckoutTests.seed
    configure=base.CheckoutTests.configure
    review=base.CheckoutTests.review
    publish=base.CheckoutTests.publish
    ready=base.CheckoutTests.ready
    basket=base.CheckoutTests.basket
    payload=base.CheckoutTests.payload
    submit=base.CheckoutTests.submit
    fail=base.CheckoutTests.fail
    http=base.CheckoutTests.http
    def workspace(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup);p=Path(t.name)/'pilot';initialize(p);return p
    def seeded_workspace(self):
        p=self.workspace()
        with connect(self.cfg.database) as c,closing(sqlite3.connect(p/'tcdc.sqlite3')) as d:
            identity=d.execute("SELECT value FROM system_metadata WHERE key='rehearsal_workspace_id'").fetchone()[0]
            c.backup(d)
            d.execute("INSERT INTO system_metadata(key,value) VALUES('rehearsal_workspace_id',?)",(identity,));d.commit()
        checked_config(p)
        return p
    def test_empty_not_pilot_accepted(self):
        p=self.workspace();r=assess(p);self.assertTrue(r['invariants_pass']);self.assertFalse(r['minimum_record_coverage']);self.assertFalse(r['pilot_certified']);self.assertFalse(r['release']['release_ready']);self.assertEqual(len(r['violation_counts']),len(CHECKS)+len(COMMERCE_CHECKS)+6)
    def test_aggregate_no_private_data(self):
        self.ready();d=self.payload('delivery');self.submit(d);p=self.seeded_workspace();r=assess(p);self.assertTrue(r['invariants_pass'],r);self.assertEqual(r['aggregate_counts']['checkouts'],1);self.assertFalse(r['minimum_record_coverage']);self.assertNotIn(d['delivery_destination'],json.dumps(r));self.assertNotIn(d['customer_phone'],json.dumps(r));self.assertNotIn(self.b,json.dumps(r))
    def test_detect_inconsistent_alias_and_revision(self):
        self.ready();p=self.seeded_workspace()
        with connect(p/'tcdc.sqlite3') as c:
            c.execute("UPDATE pcom_storefronts SET current_alias='synthetic-mismatch' WHERE business_id=?",(self.b,));c.execute('UPDATE pcom_profiles SET revision=revision+1 WHERE business_id=?',(self.b,))
        r=assess(p);self.assertFalse(r['invariants_pass']);self.assertEqual(r['violation_counts']['storefront_alias_mismatch'],1);self.assertEqual(r['violation_counts']['profile_history_revision_mismatch'],1)
    def test_invalid_workspace_rejected(self):
        with self.assertRaises(ValueError):assess(self.cfg.root)
    def test_restore_keys_and_quarantine(self):
        self.ready();d=self.payload('delivery');o,_=self.submit(d);self.assertEqual(self.svc.guest(o['id'],d['request_token'])['order_id'],o['id']);t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup);root=Path(t.name);src=root/'snapshot';out=root/'restore';snapshot(self.cfg,src);before=sha(src/'snapshot.sqlite3');report=rehearse(self.cfg,src,out);self.assertTrue(report['guest_tracking_keys_invalidated']);self.assertTrue(report['restore_quarantined']);self.assertEqual(sha(src/'snapshot.sqlite3'),before)
        p=root/'runtime';p.mkdir();(out/'rehearsal.sqlite3').rename(p/'tcdc.sqlite3');cfg=Config('test',p);self.assertTrue(restore_quarantined(cfg.database));self.assertTrue(schema_ready(cfg.database));self.assertTrue(preflight(cfg)['restore_quarantined'])
        with self.assertRaises(ValueError):create_app(cfg)
        with self.assertRaises(ValueError):migrate(cfg.database)
        for fn in (lambda:Orders(cfg).guest(o['id'],d['request_token']),lambda:Checkout(cfg).guest(o['id'],d['request_token']),lambda:Operations(cfg).guest(d['request_token'],'orders',o['id'])):
            with self.assertRaises(Fault) as ex:fn()
            self.assertEqual(ex.exception.status,404)
        self.assertEqual(self.svc.guest(o['id'],d['request_token'])['order_id'],o['id'])
        with connect(cfg.database) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM pcom_checkout_orders').fetchone()[0],1)
    def test_quarantine_staging_denied(self):
        p=self.workspace()
        with connect(p/'tcdc.sqlite3') as c:c.execute("INSERT INTO system_metadata VALUES ('restore_quarantine','offline_only')")
        with self.assertRaises(ValueError):checked_config(p)
