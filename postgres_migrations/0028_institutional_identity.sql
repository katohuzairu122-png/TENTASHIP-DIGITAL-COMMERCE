CREATE TABLE institutional_accounts (
 id TEXT COLLATE "C" PRIMARY KEY, email TEXT COLLATE "C" NOT NULL UNIQUE, label TEXT COLLATE "C" NOT NULL,
 role TEXT COLLATE "C" NOT NULL CHECK(role IN ('operator','auditor','incident_responder','privacy_reviewer','audit_reviewer')),
 state TEXT COLLATE "C" NOT NULL CHECK(state IN ('pending_enrollment','pending_mfa','disabled')),
 password_hash TEXT COLLATE "C", enrollment_hash TEXT COLLATE "C" UNIQUE, enrollment_expires_at BIGINT,
 revision BIGINT NOT NULL CHECK(revision>0), created_at BIGINT NOT NULL,
 CHECK((state='pending_enrollment' AND password_hash IS NULL AND enrollment_hash IS NOT NULL AND enrollment_expires_at IS NOT NULL)
 OR (state='pending_mfa' AND password_hash IS NOT NULL AND enrollment_hash IS NULL AND enrollment_expires_at IS NULL)
 OR (state='disabled' AND password_hash IS NULL AND enrollment_hash IS NULL AND enrollment_expires_at IS NULL))
);

CREATE TABLE institutional_identity_events (
 id TEXT COLLATE "C" PRIMARY KEY, account_id TEXT COLLATE "C" NOT NULL REFERENCES institutional_accounts(id),
 actor TEXT COLLATE "C" NOT NULL, action TEXT COLLATE "C" NOT NULL, revision BIGINT NOT NULL, created_at BIGINT NOT NULL,
 UNIQUE(account_id,revision)
);

CREATE FUNCTION trg_institutional_identity_events_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable institutional identity event' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER institutional_identity_events_no_update BEFORE UPDATE ON institutional_identity_events FOR EACH ROW EXECUTE FUNCTION trg_institutional_identity_events_no_update();

CREATE FUNCTION trg_institutional_identity_events_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable institutional identity event' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER institutional_identity_events_no_delete BEFORE DELETE ON institutional_identity_events FOR EACH ROW EXECUTE FUNCTION trg_institutional_identity_events_no_delete();

CREATE TABLE merchant_security_events (
 id TEXT COLLATE "C" PRIMARY KEY, user_id TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 action TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL
);

CREATE INDEX merchant_security_events_user ON merchant_security_events(user_id,created_at);

CREATE FUNCTION trg_merchant_security_events_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable merchant security event' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER merchant_security_events_no_update BEFORE UPDATE ON merchant_security_events FOR EACH ROW EXECUTE FUNCTION trg_merchant_security_events_no_update();

CREATE FUNCTION trg_merchant_security_events_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable merchant security event' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER merchant_security_events_no_delete BEFORE DELETE ON merchant_security_events FOR EACH ROW EXECUTE FUNCTION trg_merchant_security_events_no_delete();
