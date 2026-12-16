CREATE TABLE pcom_entitlements (
 business_id TEXT COLLATE "C" PRIMARY KEY REFERENCES pcom_profiles(business_id),
 tier TEXT COLLATE "C" NOT NULL CHECK(tier IN ('display','personal','microbusiness')),
 revision BIGINT NOT NULL CHECK(revision>0), updated_at BIGINT NOT NULL
);

CREATE TABLE pcom_entitlement_events (
 business_id TEXT COLLATE "C" NOT NULL REFERENCES pcom_entitlements(business_id), revision BIGINT NOT NULL,
 tier TEXT COLLATE "C" NOT NULL, actor_id TEXT COLLATE "C" NOT NULL REFERENCES platform_credentials(id), reason TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,revision)
);

CREATE FUNCTION trg_pcom_entitlement_events_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable entitlement history' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_entitlement_events_no_update BEFORE UPDATE ON pcom_entitlement_events FOR EACH ROW EXECUTE FUNCTION trg_pcom_entitlement_events_no_update();

CREATE FUNCTION trg_pcom_entitlement_events_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable entitlement history' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER pcom_entitlement_events_no_delete BEFORE DELETE ON pcom_entitlement_events FOR EACH ROW EXECUTE FUNCTION trg_pcom_entitlement_events_no_delete();

CREATE TABLE pcom_alerts (
 id TEXT COLLATE "C" PRIMARY KEY, source_key TEXT COLLATE "C" NOT NULL UNIQUE, business_id TEXT COLLATE "C" NOT NULL REFERENCES pcom_profiles(business_id),
 kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('order','request','fulfilment','reminder')),
 subject_id TEXT COLLATE "C" NOT NULL, state TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL, due_at BIGINT NOT NULL
);

CREATE INDEX pcom_alerts_inbox ON pcom_alerts(business_id,due_at,id);

CREATE INDEX pcom_alerts_subject ON pcom_alerts(business_id,subject_id,kind,due_at);

CREATE TABLE pcom_alert_reads (
 alert_id TEXT COLLATE "C" NOT NULL REFERENCES pcom_alerts(id), user_id TEXT COLLATE "C" NOT NULL REFERENCES users(id), read_at BIGINT NOT NULL,
 PRIMARY KEY(alert_id,user_id)
);

CREATE FUNCTION trg_pcom_alerts_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable notification' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_alerts_no_update BEFORE UPDATE ON pcom_alerts FOR EACH ROW EXECUTE FUNCTION trg_pcom_alerts_no_update();

CREATE FUNCTION trg_pcom_alerts_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable notification' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER pcom_alerts_no_delete BEFORE DELETE ON pcom_alerts FOR EACH ROW EXECUTE FUNCTION trg_pcom_alerts_no_delete();

CREATE FUNCTION trg_pcom_alert_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF EXISTS(SELECT 1 FROM pcom_profiles WHERE business_id=NEW.business_id) THEN
    INSERT INTO pcom_alerts VALUES (replace(gen_random_uuid()::text, '-', ''),'order:'||NEW.seq,NEW.business_id,'order',NEW.order_id,NEW.state,NEW.created_at,NEW.created_at);
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_alert_order AFTER INSERT ON commerce_order_events FOR EACH ROW EXECUTE FUNCTION trg_pcom_alert_order();

CREATE FUNCTION trg_pcom_alert_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF EXISTS(SELECT 1 FROM pcom_profiles WHERE business_id=NEW.business_id) THEN
    INSERT INTO pcom_alerts VALUES (replace(gen_random_uuid()::text, '-', ''),'request:'||NEW.seq,NEW.business_id,'request',NEW.request_id,NEW.state,NEW.created_at,NEW.created_at);
 INSERT INTO pcom_alerts SELECT replace(gen_random_uuid()::text, '-', ''),'reminder:'||NEW.seq,NEW.business_id,'reminder',NEW.request_id,'appointment_upcoming',NEW.created_at,GREATEST(NEW.created_at,starts_at-3600) FROM commercial_requests WHERE business_id=NEW.business_id AND id=NEW.request_id AND kind='appointment' AND NEW.state='confirmed';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_alert_request AFTER INSERT ON commercial_request_events FOR EACH ROW EXECUTE FUNCTION trg_pcom_alert_request();

CREATE FUNCTION trg_pcom_alert_fulfilment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
INSERT INTO pcom_alerts SELECT replace(gen_random_uuid()::text, '-', ''),'fulfilment:'||NEW.id,NEW.business_id,'fulfilment',NEW.order_id,NEW.state,NEW.created_at,NEW.created_at WHERE NEW.state<>'pending' AND EXISTS(SELECT 1 FROM pcom_profiles WHERE business_id=NEW.business_id);
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_alert_fulfilment AFTER INSERT ON pcom_fulfilment_events FOR EACH ROW EXECUTE FUNCTION trg_pcom_alert_fulfilment();
