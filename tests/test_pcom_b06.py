try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import secrets,unittest
from datetime import datetime,timezone,timedelta
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
import test_pcom_b04 as baseline
from tcdc.requests import Requests
from tcdc.pcom_services import Services,interval,zone
from tcdc.identity import Fault,now
from tcdc.db import connect

class ServiceTests(unittest.TestCase):
    setUp=baseline.StorefrontTests.setUp
    seed=baseline.StorefrontTests.seed
    review=baseline.StorefrontTests.review
    publish=baseline.StorefrontTests.publish
    configure=baseline.StorefrontTests.configure
    fail=baseline.StorefrontTests.fail
    http=baseline.StorefrontTests.http
    def ready(self,mode='hybrid',before=5,after=10):
        self.review();self.configure();self.entry=self.cat.entry(self.u,self.b,self.k,{'name':'Synthetic service','kind':'service'})['id'];self.publish();self.branch=self.i.create_branch(self.u,self.b,'Private operational location','UTC')['id'];self.req=Requests(self.cfg);self.req.settings(self.u,self.b,self.k,{'kind':'appointment','enabled':True});self.r=self.req.resources(self.u,self.b,{'catalogue_id':self.k,'branch_id':self.branch,'kind':'appointment','label':'Private resource'})['id'];self.svc=Services(self.cfg);self.data={'entry_id':self.entry,'timezone':'Africa/Kampala','mode':mode,'duration':30,'buffer_before':before,'buffer_after':after,'windows':[{'day':d,'start_minute':0,'end_minute':1440} for d in range(7)],'closed_dates':[],'expected_revision':0};self.svc.configure(self.t,self.b,self.r,self.data);self.start=(now()//60+180)*60
    def submit(self,start=None):
        start=start or self.start;return self.req.submit('store',self.k,{'request_token':secrets.token_hex(32),'version':self.cat.public(self.k)['version'],'kind':'appointment','branch_id':self.branch,'details':{'resource_id':self.r,'starts_at':start,'ends_at':start+1800,**({'mobile_destination':{'destination':'Synthetic private location','phone':'+256700000001'}} if self.data['mode']=='mobile' else {})}},'synthetic')[0]
    def confirm(self,r):return self.req.merchant(self.u,self.b,r['id'],{'action':'confirm','expected_revision':r['revision']})
    def change(self,**kw):return self.svc.configure(self.t,self.b,self.r,self.data|{'expected_revision':1}|kw)
    def queue(self,action,**kw):return self.svc.queue(self.t,self.b,self.r,{'action':action}|kw)
    def test_shared_capacity_padded_and_walkin(self):
        from tcdc.shared_capacity import Capacity
        self.ready();other=self.req.resources(self.u,self.b,{'catalogue_id':self.k,'branch_id':self.branch,'kind':'appointment','label':'Second resource'})['id']
        self.svc.configure(self.t,self.b,other,self.data)
        Capacity(self.cfg.database).groups(self.u,self.b,{'branch_id':self.branch,'label':'Shared operator','capacity':1,'resource_ids':[self.r,other]})
        self.confirm(self.submit())
        def second(at):
            return self.req.submit('store',self.k,{'request_token':secrets.token_hex(32),'version':self.cat.public(self.k)['version'],'kind':'appointment','branch_id':self.branch,'details':{'resource_id':other,'starts_at':at,'ends_at':at+1800}},'synthetic')[0]
        self.fail('shared_capacity_conflict',second,self.start+1800)
        self.assertEqual(self.confirm(second(self.start+2700))['state'],'confirmed')
        waiting=self.svc.queue(self.t,self.b,other,{'action':'enqueue'})['items'][0]
        with patch('tcdc.pcom_services.now',return_value=self.start-600):
            self.fail('shared_capacity_conflict',self.svc.queue,self.t,self.b,other,{'action':'start','id':waiting['id'],'expected_revision':1})
    def test_local_windows_and_closed_dates(self):
        self.ready();d=datetime.fromtimestamp(self.start,zone('Africa/Kampala'));self.change(closed_dates=[d.date().isoformat()]);self.fail('outside_service_window',self.submit)
    def test_duration_and_public_discovery(self):
        self.ready();d=self.req.discover('store',self.k);r=d['resources'][0];self.assertEqual(r['label'],'Synthetic service');self.assertEqual(r['booking_rule']['timezone'],'Africa/Kampala');self.assertNotIn('Private resource',str(d));self.assertEqual(self.submit()['payload']['service_id'],self.entry)
        with connect(self.cfg.database) as c:
            x=c.execute('SELECT * FROM pcom_service_rules').fetchone();self.fail('service_duration_restricted',interval,x,self.start,self.start+900)
    def test_confirm_race(self):
        self.ready();a=self.submit();b=self.submit(self.start+1800)
        def f(r):
            try:return self.confirm(r)['state']
            except Fault as e:return e.code
        with ThreadPoolExecutor(2) as pool:out=list(pool.map(f,[a,b]))
        self.assertCountEqual(out,['confirmed','booking_conflict'])
    def test_rule_changes_preserve_confirmed_and_stale_pending(self):
        self.ready();a=self.confirm(self.submit());pending=self.submit(self.start+3600);self.change(buffer_after=0,buffer_before=0);self.fail('service_rule_changed',self.confirm,pending);self.fail('booking_conflict',self.submit,self.start+1800);self.assertEqual(self.req.merchant(self.u,self.b,a['id'])['state'],'confirmed')
    def test_walkin_only_blocks_guest(self):
        self.ready('walk_in');self.assertEqual(self.req.discover('store',self.k)['resources'],[]);self.fail('service_unavailable',self.submit);self.assertEqual(self.queue('enqueue')['items'][0]['state'],'waiting')
    def test_appointment_priority_fifo(self):
        self.ready();self.confirm(self.submit());a=self.queue('enqueue')['items'][0];b=self.queue('enqueue')['items'][0];self.fail('queue_priority',self.queue,'start',id=b['id'],expected_revision=1)
        with patch('tcdc.pcom_services.now',return_value=self.start-600):self.fail('booking_conflict',self.queue,'start',id=a['id'],expected_revision=1)
        with patch('tcdc.pcom_services.now',return_value=self.start-7200):
            self.queue('start',id=a['id'],expected_revision=1);self.fail('booking_conflict',self.queue,'start',id=b['id'],expected_revision=1);self.queue('complete',id=a['id'],expected_revision=2)
    def test_mobile_mode_and_privacy(self):
        self.ready('mobile');self.fail('service_mode_restricted',self.queue,'enqueue');a=self.submit();self.assertEqual(a['payload']['service_mode'],'mobile');self.assertNotIn('address',str(a));self.assertEqual(self.confirm(a)['state'],'confirmed')
    def test_role_revision_and_http(self):
        self.ready();path=f'/api/v1/businesses/{self.b}/pcom/services/{self.r}';self.assertEqual(self.http(path)[0],401);self.assertEqual(self.http(path,token=self.vt)[0],404);self.assertEqual(self.http(path,token=self.t)[0],200);self.assertEqual(self.http(path,'PUT',self.data,self.t)[0],409);self.assertEqual(self.http(path+'/walkins','POST',{'action':'enqueue'},self.t)[0],200);self.assertEqual(self.http(path+'/walkins',token=self.t)[0],200)
    def test_dst_rejected(self):
        self.ready();self.change(timezone='America/New_York',buffer_before=0,buffer_after=0)
        start=int(datetime(2027,11,7,5,0,tzinfo=timezone.utc).timestamp())
        with connect(self.cfg.database) as c:self.fail('ambiguous_service_time',interval,c.execute('SELECT * FROM pcom_service_rules').fetchone(),start,start+1800)
    def test_revocation_blocks_new_queue(self):
        self.ready();q=self.queue('enqueue')['items'][0];self.review(2,publication=False,orders=False,appointments=False,requests=False);self.fail('pcom_appointments_disabled',self.queue,'enqueue');self.assertEqual(self.queue('cancel',id=q['id'],expected_revision=1)['items'][0]['state'],'cancelled')

    def test_public_storefront_and_legacy_rule_denial(self):
        self.ready();status,headers,body=self.http('/shop/'+self.b);self.assertEqual(status,200);self.assertIn('Appointments and walk-ins',body);self.assertIn('Request a service appointment',body);self.assertNotIn('Private resource',body)
        legacy=f'/api/v1/businesses/{self.b}/booking-resources/{self.r}/booking-rule';self.assertEqual(self.http(legacy,'PUT',{'expected_revision':0,'min_minutes':1,'max_minutes':100,'windows':[]},self.t)[0],409)
    def test_migration_preserves_existing_confirmed_booking(self):
        import shutil
        from tcdc.db import MIGRATIONS,migrate
        from tcdc.config import Config
        self.ready();a=self.confirm(self.submit());root=self.cfg.root/'rehearsal';root.mkdir();old=root/'migrations';old.mkdir();[shutil.copy(f,old) for f in [f for f in sorted(MIGRATIONS.glob('*.sql')) if int(f.name.split('_')[0])<=25]]
        # Copy a live synthetic database, remove only new B06 structures to simulate v0.35.0.
        cfg=Config('test',root)
        with connect(self.cfg.database) as source, connect(cfg.database) as dest:source.backup(dest)
        with connect(cfg.database) as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM booking_attendance_outcomes').fetchone()[0],0)
            # 0052 (anonymous followers) is removed first; its table is additive and empty in this fixture (the stricter delete guard is re-created by the migration).
            for trig in ('business_followers_limit','business_followers_immutable'):c.execute('DROP TRIGGER '+trig)
            c.execute('DROP TABLE business_followers')
            c.execute("DELETE FROM schema_migrations WHERE version='0052_followers_brand.sql'")
            # 0051 (open-order limits and notification outbox) is removed first; its tables are additive and empty in this fixture.
            for trig in ('commerce_orders_open_cap','commerce_orders_notify'):c.execute('DROP TRIGGER '+trig)
            for table in ('notification_receipts','notification_outbox','order_notification_subscriptions','order_limits','order_limit_default'):c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0051_order_limits_notifications.sql'")
            # 0050 (profile details, catalogue order, decision notices, ordering preference) is removed first; its tables are additive and empty in this fixture.
            c.execute('DROP TRIGGER publication_reviews_decision_notice')
            for table in ('decision_notice_reads','decision_notices','catalogue_display_order','business_profile_details','ordering_preferences'):c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0050_r03_profile_notices.sql'")
            # 0049 (email delivery diagnostics) is removed first; its tables are additive and empty in this fixture.
            for table in ('email_delivery_outcomes','account_email_changes'):c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0049_email_delivery.sql'")
            # 0048 (platform promotions) is removed first; its tables are additive and empty in this fixture.
            for table in ('promotion_events','promotions','promotion_media'):c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0048_promotions.sql'")
            # 0047 (capacity counters) is removed first; its counters are derived and re-creatable.
            for name in ('capacity_profiles_insert','capacity_profiles_delete','capacity_entries_insert','capacity_entries_delete','capacity_entries_archive','capacity_entries_unarchive','capacity_media_insert','capacity_media_delete','capacity_media_r2_insert','capacity_media_r2_delete','product_media_r2_immutable'):c.execute('DROP TRIGGER '+name)
            c.execute('DROP TABLE product_media_r2');c.execute('DROP TABLE capacity_usage');c.execute("DELETE FROM schema_migrations WHERE version='0047_capacity.sql'")
            # 0046 (trust and support) is removed first; its tables are additive and synthetic in this fixture.
            for name in ('business_verification_events_no_update','business_verification_events_no_delete','dispute_events_no_update','dispute_events_no_delete','platform_announcement_events_no_update','platform_announcement_events_no_delete'):c.execute('DROP TRIGGER '+name)
            for table in ('platform_announcement_events','platform_announcements','dispute_events','disputes','trust_reports','business_hours','business_verification_events','business_verification'):c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0046_trust_support.sql'")
            # 0045 (media cleanup) is removed first: restore the unconditional delete refusal it replaced.
            c.execute('DROP TRIGGER product_media_guarded_delete');c.execute("CREATE TRIGGER product_media_no_delete BEFORE DELETE ON product_media_objects BEGIN SELECT RAISE(ABORT,'immutable image'); END")
            c.execute("DELETE FROM schema_migrations WHERE version='0045_media_cleanup.sql'")
            # 0044 (session policy) is removed first; its lifetime rows are synthetic and re-derivable.
            for name in ('sessions_lifetime_on_insert','sessions_lifetime_on_delete'):c.execute('DROP TRIGGER '+name)
            c.execute('DROP TABLE session_lifetimes');c.execute("DELETE FROM schema_migrations WHERE version='0044_session_policy.sql'")
            # 0043 (free onboarding) is removed next; its policy, grants and immutable history are synthetic in this fixture.
            for name in ('pcom_profiles_free_grant','free_onboarding_grants_no_update','free_onboarding_grants_no_delete','free_onboarding_policy_no_delete','free_onboarding_policy_events_no_update','free_onboarding_policy_events_no_delete'):c.execute('DROP TRIGGER '+name)
            for table in ('free_onboarding_grants','free_onboarding_policy_events','free_onboarding_policy'):c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0043_free_onboarding.sql'")
            # 0042 (location management) is removed first; its guards and immutable table are empty in this fixture.
            for name in ('pcom_retired_no_stock','pcom_retired_no_qr','pcom_retired_no_resource','pcom_retired_no_member','pcom_location_retire_guard','pcom_location_retirements_no_update','pcom_location_retirements_no_delete'):c.execute('DROP TRIGGER '+name)
            self.assertEqual(c.execute('SELECT COUNT(*) FROM pcom_location_retirements').fetchone()[0],0);c.execute('DROP TABLE pcom_location_retirements');c.execute("DELETE FROM schema_migrations WHERE version='0042_location_management.sql'")
            # 0041 (publication enforcement), then 0040 (publication governance and product lifecycle), are removed first.
            c.execute('DROP TRIGGER catalogue_versions_require_publication_approval');c.execute('DROP TABLE publication_approval_legacy');c.execute("DELETE FROM schema_migrations WHERE version='0041_publication_enforcement.sql'")
            for name in ('entry_lifecycle_events','entry_lifecycle','publication_review_events','publication_reviews','publication_approvals'):c.execute('DROP TABLE '+name)
            c.execute("DELETE FROM schema_migrations WHERE version='0040_publication_governance.sql'")
            # 0039 (contact and delivery location) is removed first.
            c.execute('DROP TABLE order_delivery_locations');c.execute('DROP TABLE business_contacts');c.execute("DELETE FROM schema_migrations WHERE version='0039_contact_location.sql'")
            # 0038 (request messages) is removed first.
            c.execute('DROP TABLE request_messages');c.execute("DELETE FROM schema_migrations WHERE version='0038_request_messages.sql'")
            # 0037 (enforcement policy, proofs, custody events, recovery noise) is removed first, together with its trigger.
            c.execute('DROP TRIGGER sessions_require_mfa_proof')
            for name in ('account_recovery_noise','merchant_mfa_custody_events','merchant_mfa_login_proofs','merchant_mfa_enrol_sessions','merchant_mfa_policy'):c.execute('DROP TABLE '+name)
            c.execute("DELETE FROM schema_migrations WHERE version='0037_mfa_enforcement.sql'")
            for name in ('merchant_mfa_events','merchant_mfa_recovery_codes','merchant_mfa_factors'):c.execute('DROP TABLE '+name)
            c.execute("DELETE FROM schema_migrations WHERE version='0036_merchant_mfa.sql'")
            for name in ('account_security_events','account_challenges','account_verifications'):c.execute('DROP TABLE '+name)
            c.execute("DELETE FROM schema_migrations WHERE version='0035_account_recovery.sql'")
            c.execute('DROP TABLE booking_attendance_outcomes');c.execute("DELETE FROM schema_migrations WHERE version='0034_booking_attendance_outcomes.sql'")
            for name in ('pcom_alert_order','pcom_alert_request','pcom_alert_fulfilment'):c.execute('DROP TRIGGER '+name)
            for name in ('pcom_alert_reads','pcom_alerts','pcom_entitlement_events','pcom_entitlements'):c.execute('DROP TABLE '+name)
            for table in ('checkout_zone_agreements','delivery_zone_revisions','order_return_resolutions','mobile_service_destinations'):
                self.assertEqual(c.execute('SELECT COUNT(*) FROM '+table).fetchone()[0],0)
                c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0033_commercial_resolution.sql'")
            c.execute('DROP TRIGGER branch_preparation_grants_membership_reset')
            for table in ('branch_preparation_grants','booking_capacity_revisions'):
                self.assertEqual(c.execute('SELECT COUNT(*) FROM '+table).fetchone()[0],0)
                c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0032_branch_operations.sql'")
            for table in ('pcom_delivery_failures','pcom_delivery_fee_rules'):
                self.assertEqual(c.execute('SELECT COUNT(*) FROM '+table).fetchone()[0],0)
                c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0031_delivery_controls.sql'")
            for table in ('booking_capacity_members','booking_capacity_groups'):
                self.assertEqual(c.execute('SELECT COUNT(*) FROM '+table).fetchone()[0],0)
                c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0030_shared_capacity.sql'")
            for table in ('institutional_auth_events','institutional_sessions','institutional_mfa_factors'):
                self.assertEqual(c.execute('SELECT COUNT(*) FROM '+table).fetchone()[0],0)
                c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0029_institutional_mfa.sql'")
            # Reverse only empty extension tables in this synthetic historic fixture.
            for table in ('institutional_identity_events','institutional_accounts','merchant_security_events'):
                self.assertEqual(c.execute('SELECT COUNT(*) FROM '+table).fetchone()[0],0)
                c.execute('DROP TABLE '+table)
            c.execute("DELETE FROM schema_migrations WHERE version='0028_institutional_identity.sql'")
            c.execute("DELETE FROM schema_migrations WHERE version='0027_pcom_operations.sql'")
            c.execute('DROP TABLE pcom_service_allocations');c.execute('DROP TABLE pcom_walkins');c.execute('DROP TABLE pcom_service_rules');c.execute("DELETE FROM schema_migrations WHERE version='0026_pcom_services.sql'")
            before=dict(c.execute('SELECT * FROM commercial_requests WHERE id=?',(a['id'],)).fetchone())
        migrate(cfg.database);migrate(cfg.database)
        with connect(cfg.database) as c:
            self.assertEqual(dict(c.execute('SELECT * FROM commercial_requests WHERE id=?',(a['id'],)).fetchone()),before);self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT);self.assertFalse(c.execute('PRAGMA foreign_key_check').fetchall())
