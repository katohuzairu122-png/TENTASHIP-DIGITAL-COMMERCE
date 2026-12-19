try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import json, sqlite3, shutil, unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from datetime import datetime, timezone
import test_catalogue as base
from tcdc.db import connect, migrate, MIGRATIONS
from tcdc.identity import Identity, Fault
from tcdc.inventory import Inventory, is_open, schedule_value

class InventoryTests(unittest.TestCase):
    setUp=base.CatalogueTests.setUp
    req=base.CatalogueTests.req
    create=base.CatalogueTests.create
    path=base.CatalogueTests.path
    entry=base.CatalogueTests.entry
    publish=base.CatalogueTests.publish
    public=base.CatalogueTests.public
    other=base.CatalogueTests.other
    def stock(self,n=10,variant=False,schedule=None,threshold=2):
        self.k=self.create(); self.e=self.entry(self.k)[1]['id']; self.branch=Identity(self.c.database).create_branch(self.user,self.b,'Main','Asia/Kuwait')['id']; self.invroot=f'businesses/{self.b}/branches/{self.branch}/inventory'; self.ep=self.path(self.k)+'/entries/'+self.e+'/details'
        if variant: self.details({'variants':[{'sku':'MED','options':{'Size':'M'}},{'sku':'LARGE','options':{'Size':'L'}}]})
        self.data={'catalogue_id':self.k,'entry_id':self.e,'variant_sku':'MED' if variant else '', 'on_hand':n,'threshold':threshold,'schedule':schedule}; status,d=self.req(self.invroot,'POST',self.data); self.assertEqual(status,201,d); self.i=d['item_id']; self.url=self.invroot+'/'+self.i; return d
    def details(self,d): return self.req(self.ep,'PUT',{'expected_revision':self.req(self.path(self.k))[1]['revision'],'details':d})
    def hold(self,n=3,key='request-1',ttl=900,token=True): return self.req(self.url+'/reservations','POST',{'quantity':n,'request_key':key,'ttl_seconds':ttl},token)
    def reconcile(self,n,rev=None,**extra): return self.req(self.url+'/reconcile','POST',{'expected_revision':rev if rev is not None else self.req(self.url)[1]['revision'],'on_hand':n,'reason':'physical count',**extra})
    def change(self,r,action): return self.req(self.url+'/reservations/'+r+'/'+action,'POST',{})
    def test_create_list_and_low_stock(self):
        d=self.stock(2); self.assertTrue(d['low_stock']); self.assertEqual(d['available'],2); self.assertEqual(self.req(self.invroot)[1]['items'][0]['item_id'],self.i); self.assertEqual(self.req(self.invroot,'POST',self.data)[0],409)
    def test_separate_branches_same_identity(self):
        self.stock(); b=Identity(self.c.database).create_branch(self.user,self.b,'Second','UTC')['id']; p=f'businesses/{self.b}/branches/{b}/inventory'; s,d=self.req(p,'POST',{**self.data,'on_hand':20}); self.assertEqual(s,201); self.assertEqual(d['item_id'],self.i); self.hold(); self.assertEqual(self.req(p+'/'+self.i)[1]['available'],20); self.assertEqual(self.req(self.url)[1]['available'],7)
    def test_variant_identity_protected(self):
        self.stock(variant=True); self.assertEqual(self.details({'variants':[{'sku':'MED','options':{'Size':'L'}}]})[0],409); self.assertEqual(self.details({})[0],409); self.assertEqual(self.details({'description':'updated','variants':[{'sku':'med','options':{'size':'m'}}]})[0],200); self.assertEqual(self.req(self.path(self.k)+'/entries/'+self.e,'DELETE')[0],409); self.assertEqual(self.req(self.path(self.k)+'/entries/'+self.e,'PATCH',{'kind':'service'})[0],409)
    def test_base_identity_cannot_change_to_variants(self):
        self.stock(); self.assertEqual(self.details({'variants':[{'sku':'M','options':{'Size':'M'}}]})[0],409)
    def test_invalid_variant_and_service(self):
        self.stock(); self.assertEqual(self.req(self.invroot,'POST',{**self.data,'variant_sku':'bad'})[0],400); service=self.entry(self.k,kind='service')[1]['id']; self.assertEqual(self.req(self.invroot,'POST',{**self.data,'entry_id':service})[0],409)
    def test_guest_and_cross_tenant(self):
        self.stock(); t,b=self.other(); self.assertEqual(self.req(self.url,token=False)[0],401); self.assertEqual(self.req(self.url,token=t)[0],404); self.assertEqual(self.hold(token=t)[0],404); self.assertEqual(self.req(f'businesses/{b}/branches/{self.branch}/inventory',token=t)[0],404)
    def test_branch_staff_read_only(self):
        self.stock(); ident=Identity(self.c.database); u=ident.register('staff@test.example','local-password-123','staff')['id']; t=ident.login('staff@test.example','local-password-123','staff')['access_token']; ident.grant(self.user,self.b,u,'staff',self.branch); self.assertEqual(self.req(self.url,token=t)[0],200); self.assertEqual(self.hold(token=t)[0],403); self.assertEqual(self.req(self.url+'/history',token=t)[0],403); b=ident.create_branch(self.user,self.b,'Other','UTC')['id']; self.assertEqual(self.req(f'businesses/{self.b}/branches/{b}/inventory',token=t)[0],404); ident.revoke(self.user,self.b,u); self.assertEqual(self.req(self.url,token=t)[0],404)
    def test_manager_write(self):
        self.stock(); t,_=self.other('manager'); self.assertEqual(self.hold(token=t)[0],200)
    def test_reserve_and_release(self):
        self.stock(); s,r=self.hold(); self.assertEqual(s,200); self.assertEqual(self.req(self.url)[1]['available'],7); self.assertEqual(self.change(r['id'],'release')[1]['state'],'released'); self.assertEqual(self.change(r['id'],'release')[0],200); self.assertEqual(self.change(r['id'],'consume')[0],409); self.assertEqual(self.req(self.url)[1]['available'],10)
    def test_consume_exactly_once(self):
        self.stock(); r=self.hold()[1]; self.assertEqual(self.change(r['id'],'consume')[1]['state'],'consumed'); self.assertEqual(self.change(r['id'],'consume')[0],200); self.assertEqual(self.req(self.url)[1]['on_hand'],7); self.assertEqual(self.change(r['id'],'release')[0],409)
    def test_idempotency_conflict(self):
        self.stock(); r=self.hold()[1]; self.assertEqual(self.hold()[1]['id'],r['id']); self.assertEqual(self.hold(4)[0],409); self.assertEqual(self.hold(ttl=800)[0],409); self.assertEqual(self.req(self.url)[1]['reserved'],3)
    def test_overreservation_and_reconcile(self):
        self.stock(); self.hold(8); self.assertEqual(self.hold(3,'other')[0],409); self.assertEqual(self.reconcile(7)[0],409); self.assertEqual(self.reconcile(8)[0],200); self.assertTrue(self.req(self.url)[1]['low_stock']); self.assertEqual(self.reconcile(9,rev=1)[0],409)
    def test_expiry_releases_capacity_and_audit(self):
        self.stock(); with_now=1700000000
        with patch('tcdc.inventory.now',return_value=with_now): r=self.hold(10,ttl=10)[1]; self.assertEqual(self.req(self.url)[1]['available'],0)
        with patch('tcdc.inventory.now',return_value=with_now+10):
            self.assertEqual(self.req(self.url)[1]['available'],10); self.assertEqual(self.change(r['id'],'consume')[0],409); self.assertEqual(self.req(self.url+'/expire','POST',{})[1]['expired'],1); self.assertEqual(self.req(self.url+'/expire','POST',{})[1]['expired'],0); self.assertEqual(self.hold(10,'new')[0],200); self.assertEqual(self.hold(10,ttl=10)[1]['state'],'expired')
        self.assertIn('expire',[x['action'] for x in self.req(self.url+'/history')[1]['items']])
    def test_schedule_boundaries_and_timezone(self):
        windows=[{'weekday':0,'start_minute':600,'end_minute':660}]; self.stock(schedule=windows); start=int(datetime(2026,12,14,7,tzinfo=timezone.utc).timestamp()); self.assertTrue(is_open(windows,'Asia/Kuwait',start)); self.assertFalse(is_open(windows,'Asia/Kuwait',start+3600)); self.assertFalse(is_open(windows,'Asia/Kuwait',start-1));
        with patch('tcdc.inventory.now',return_value=start-1): self.assertEqual(self.hold()[0],409)
        with patch('tcdc.inventory.now',return_value=start): self.assertEqual(self.hold()[0],200)
    def test_closed_schedule_and_invalid_schedule(self):
        self.stock(schedule=[]); self.assertEqual(self.hold()[0],409); self.assertEqual(self.reconcile(10,schedule=[{'weekday':0,'start_minute':60,'end_minute':30}])[0],400); self.assertEqual(self.reconcile(10,schedule=[{'weekday':0,'start_minute':0,'end_minute':60},{'weekday':0,'start_minute':30,'end_minute':90}])[0],400); self.assertEqual(self.reconcile(10,schedule=None)[0],200); self.assertEqual(self.hold()[0],200)
    def test_public_snapshot_private_inventory(self):
        self.stock(); self.publish(self.k); old=self.public(self.k)[1]; self.hold(); self.reconcile(20); self.assertEqual(self.public(self.k)[1],old); self.assertNotIn('on_hand',json.dumps(old))
    def test_archive_blocks_new_holds(self):
        self.stock(); self.req(self.path(self.k)+'/archive','POST',{}); self.assertEqual(self.hold()[0],409)
    def test_race_no_oversell(self):
        self.stock(5); s=Inventory(self.c.database)
        def attempt(j):
            try: s.reserve(self.user,self.b,self.branch,self.i,{'request_key':str(j),'quantity':3}); return 200
            except Fault as e: return e.status
        with ThreadPoolExecutor(max_workers=2) as pool: self.assertEqual(sorted(pool.map(attempt,range(2))),[200,409])
        self.assertEqual(self.req(self.url)[1]['available'],2)
    def test_immutable_history_and_fk(self):
        self.stock(); self.hold(); self.reconcile(12); self.assertEqual([e['action'] for e in self.req(self.url+'/history')[1]['items']],['reconcile','reserve','initialize']);
        with connect(self.c.database) as c:
            with self.assertRaises(sqlite3.IntegrityError): c.execute('DELETE FROM inventory_events')
            with self.assertRaises(sqlite3.IntegrityError): c.execute('UPDATE inventory_events SET reason=\'fake\'')
            with self.assertRaises(sqlite3.IntegrityError): c.execute('INSERT INTO inventory_stock(business_id,branch_id,item_id) VALUES (?,?,?)',(self.b,'bad',self.i))
    def test_wrong_context_reservation(self):
        self.stock(); r=self.hold()[1]; b=Identity(self.c.database).create_branch(self.user,self.b,'Other','UTC')['id']; p=f'businesses/{self.b}/branches/{b}/inventory'; self.req(p,'POST',self.data); self.assertEqual(self.req(p+'/'+self.i+'/reservations/'+r['id']+'/consume','POST',{})[0],404)
    def test_bad_numeric_inputs(self):
        self.stock(); self.assertEqual(self.hold(True)[0],400); self.assertEqual(self.hold(-1)[0],400); self.assertEqual(self.hold(ttl=3601)[0],400); self.assertEqual(self.reconcile(-1)[0],400)
    def test_upgrade_from_batch05(self):
        p=self.c.root/'previous'; p.mkdir();
        for f in sorted(MIGRATIONS.glob('000[1234]*')): shutil.copy(f,p)
        db=self.c.root/'previous.sqlite'; migrate(db,p); ident=Identity(db); u=ident.register('upgrade@local.test','password-12345','local')['id']; b=ident.create_business(u,'Existing')['id']; 
        # Historical fixture: Batch 05 did not have a licensing gate.
        with patch('tcdc.licensing.gate'):
            branch=ident.create_branch(u,b,'Main','UTC')['id']
        with connect(db) as c:
            c.execute('INSERT INTO catalogues(id,business_id,name,industry) VALUES (?,?,?,?)',('a'*32,b,'Menu','retail')); c.execute('INSERT INTO catalogue_entries VALUES (?,?,?,?,?,?)',('b'*32,b,'a'*32,'product','Coffee',None))
        migrate(db); d=Inventory(db).create(u,b,branch,{'catalogue_id':'a'*32,'entry_id':'b'*32,'on_hand':5}); self.assertEqual(d['available'],5)
        with connect(db) as c: self.assertEqual(c.execute('SELECT count(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
