"""TCDC-UAT-01/02 release-candidate closure: publication approval is enforced for every engine and legacy state is reconciled
only from verified historical publication evidence. Synthetic data; upgrades a real pre-0040 schema (the staging baseline shape)."""
import shutil, sqlite3, tempfile, unittest
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate, connect, MIGRATIONS
from tcdc.identity import Identity, Fault
from tcdc.catalogue import Catalogue
from tcdc.pcom import PCOM, REVIEWS, CAPABILITIES
from tcdc.platform import Platform
from tests.approvals import approve

class EnforcementTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);self.root=Path(tmp.name)
        # Baseline: only migrations before 0040 (staging holds 39 receipts), with historical-looking data.
        prev=self.root/'prev';prev.mkdir();[shutil.copy(f,prev) for f in MIGRATIONS.glob('*.sql') if f.name<'0040']
        self.db=self.root/'baseline.sqlite';migrate(self.db,prev)
        self.i=Identity(self.db);self.cat=Catalogue(self.db)
        self.u=self.i.register('owner@example.test','password-12345','t')['id'];self.t=self.i.login('owner@example.test','password-12345','t')['access_token']
        from unittest.mock import patch
        self.biz={}
        for name,publication,publish in (('published',1,True),('flag_only',1,False),('withdrawn',0,True)):
            b=self.i.create_business(self.u,name)['id'];self.biz[name]=b
            with sqlite3.connect(self.db) as c:
                c.execute("INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision,contact_review,identity_review,eligibility_review,publication) VALUES (?,'individual','personal','home','products','UG',1,1,1,1,?)",(b,publication))
            with patch('tcdc.pcom.require_capability'),patch('tcdc.pcom.require_publication_approval'),patch('tcdc.licensing.gate'):
                k=self.cat.create(self.u,b,{'name':'Menu'})['id'];self.cat.entry(self.u,b,k,{'name':'Item','kind':'product'})
                if publish:
                    self.cat.publish(self.u,b,k,{'expected_revision':self.cat.detail(self.u,b,k)['revision']})
                    if not publication:self.cat.withdraw(self.u,b,k)
            self.biz[name+'_k']=k
        migrate(self.db)
    def rows(self,sql,*a):
        with sqlite3.connect(self.db) as c:return c.execute(sql,a).fetchall()
    def test_reconciliation_uses_historical_evidence_only(self):
        ok=self.rows('SELECT business_id,business_approved,menu_gate,menu_approved FROM publication_approvals')
        self.assertEqual(ok,[(self.biz['published'],1,1,1)])
        leg=self.rows('SELECT business_id,evidence_versions FROM publication_approval_legacy');self.assertEqual(leg,[(self.biz['published'],1)])
        self.assertEqual(self.rows('SELECT COUNT(*) FROM publication_approvals WHERE business_id IN (?,?)',self.biz['flag_only'],self.biz['withdrawn'])[0][0],0,'unreviewed businesses are never approved automatically')
        with sqlite3.connect(self.db) as c:
            with self.assertRaisesRegex(sqlite3.DatabaseError,'immutable legacy reconciliation'):c.execute('UPDATE publication_approval_legacy SET evidence_versions=9')
    def test_database_blocks_versions_for_unreviewed_businesses_in_every_engine(self):
        b,k=self.biz['flag_only'],self.biz['flag_only_k']
        with self.assertRaises(Fault) as e:self.cat.publish(self.u,b,k,{'expected_revision':self.cat.detail(self.u,b,k)['revision']})
        self.assertEqual(e.exception.code,'publication_approval_required')
        with sqlite3.connect(self.db) as c:  # an engine that skips the application check still cannot create a version
            with self.assertRaisesRegex(sqlite3.DatabaseError,'publication approval required'):c.execute("INSERT INTO catalogue_versions VALUES (?,?,99,'{}',1,?)",(b,k,self.u))
    def test_reconciled_business_keeps_publishing_but_a_category_change_does_not_carry_over(self):
        b,k=self.biz['published'],self.biz['published_k']
        with sqlite3.connect(self.db) as c:c.execute("UPDATE pcom_profiles SET activity='services' WHERE business_id=?",(b,))  # unapproved category
        with self.assertRaises(Fault) as e:self.cat.publish(self.u,b,k,{'expected_revision':self.cat.detail(self.u,b,k)['revision']})
        self.assertEqual(e.exception.code,'publication_approval_required')
    def test_operator_capability_change_is_not_an_approval(self):
        cfg=Config('test',self.root/'c2');migrate(cfg.database)
        # Re-enrol the same shape in a fresh upgraded database to exercise the operator route end to end.
        i=Identity(cfg.database);u=i.register('o2@example.test','password-12345','t')['id'];t=i.login('o2@example.test','password-12345','t')['access_token'];nb=i.create_business(u,'x')['id']
        p=PCOM(cfg);p.merchant(t,nb,dict(legal_identity='individual',workspace='personal',operating_model='home',activity='products',country='UG',expected_revision=0))
        op=Platform(cfg).provision('Synthetic','operator',30)['access_token']
        body={k:True for k in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':1,'reason':'Synthetic bypass attempt'}
        with self.assertRaises(Fault) as e:p.institutional(op,nb,body)
        self.assertEqual(e.exception.code,'review_required')
        approve(cfg.database,nb);self.assertTrue(p.institutional(op,nb,body)['local_capabilities']['publication'])

if __name__=='__main__': unittest.main()
