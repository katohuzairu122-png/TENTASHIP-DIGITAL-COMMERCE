CREATE TABLE pcom_entitlements (
 business_id TEXT PRIMARY KEY REFERENCES pcom_profiles(business_id),
 tier TEXT NOT NULL CHECK(tier IN ('display','personal','microbusiness')),
 revision INTEGER NOT NULL CHECK(revision>0), updated_at INTEGER NOT NULL
);
CREATE TABLE pcom_entitlement_events (
 business_id TEXT NOT NULL REFERENCES pcom_entitlements(business_id), revision INTEGER NOT NULL,
 tier TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES platform_credentials(id), reason TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,revision)
);
CREATE TRIGGER pcom_entitlement_events_no_update BEFORE UPDATE ON pcom_entitlement_events BEGIN
 SELECT RAISE(ABORT,'immutable entitlement history');
END;
CREATE TRIGGER pcom_entitlement_events_no_delete BEFORE DELETE ON pcom_entitlement_events BEGIN
 SELECT RAISE(ABORT,'immutable entitlement history');
END;
CREATE TABLE pcom_alerts (
 id TEXT PRIMARY KEY, source_key TEXT NOT NULL UNIQUE, business_id TEXT NOT NULL REFERENCES pcom_profiles(business_id),
 kind TEXT NOT NULL CHECK(kind IN ('order','request','fulfilment','reminder')),
 subject_id TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL, due_at INTEGER NOT NULL
);
CREATE INDEX pcom_alerts_inbox ON pcom_alerts(business_id,due_at,id);
CREATE INDEX pcom_alerts_subject ON pcom_alerts(business_id,subject_id,kind,due_at);
CREATE TABLE pcom_alert_reads (
 alert_id TEXT NOT NULL REFERENCES pcom_alerts(id), user_id TEXT NOT NULL REFERENCES users(id), read_at INTEGER NOT NULL,
 PRIMARY KEY(alert_id,user_id)
);
CREATE TRIGGER pcom_alerts_no_update BEFORE UPDATE ON pcom_alerts BEGIN
 SELECT RAISE(ABORT,'immutable notification');
END;
CREATE TRIGGER pcom_alerts_no_delete BEFORE DELETE ON pcom_alerts BEGIN
 SELECT RAISE(ABORT,'immutable notification');
END;
CREATE TRIGGER pcom_alert_order AFTER INSERT ON commerce_order_events WHEN EXISTS(SELECT 1 FROM pcom_profiles WHERE business_id=NEW.business_id) BEGIN
 INSERT INTO pcom_alerts VALUES (lower(hex(randomblob(16))),'order:'||NEW.seq,NEW.business_id,'order',NEW.order_id,NEW.state,NEW.created_at,NEW.created_at);
END;
CREATE TRIGGER pcom_alert_request AFTER INSERT ON commercial_request_events WHEN EXISTS(SELECT 1 FROM pcom_profiles WHERE business_id=NEW.business_id) BEGIN
 INSERT INTO pcom_alerts VALUES (lower(hex(randomblob(16))),'request:'||NEW.seq,NEW.business_id,'request',NEW.request_id,NEW.state,NEW.created_at,NEW.created_at);
 INSERT INTO pcom_alerts SELECT lower(hex(randomblob(16))),'reminder:'||NEW.seq,NEW.business_id,'reminder',NEW.request_id,'appointment_upcoming',NEW.created_at,MAX(NEW.created_at,starts_at-3600) FROM commercial_requests WHERE business_id=NEW.business_id AND id=NEW.request_id AND kind='appointment' AND NEW.state='confirmed';
END;
CREATE TRIGGER pcom_alert_fulfilment AFTER INSERT ON pcom_fulfilment_events BEGIN
 INSERT INTO pcom_alerts SELECT lower(hex(randomblob(16))),'fulfilment:'||NEW.id,NEW.business_id,'fulfilment',NEW.order_id,NEW.state,NEW.created_at,NEW.created_at WHERE NEW.state<>'pending' AND EXISTS(SELECT 1 FROM pcom_profiles WHERE business_id=NEW.business_id);
END;
