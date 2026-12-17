CREATE TABLE institutional_accounts (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, label TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('operator','auditor','incident_responder','privacy_reviewer','audit_reviewer')),
 state TEXT NOT NULL CHECK(state IN ('pending_enrollment','pending_mfa','disabled')),
 password_hash TEXT, enrollment_hash TEXT UNIQUE, enrollment_expires_at INTEGER,
 revision INTEGER NOT NULL CHECK(revision>0), created_at INTEGER NOT NULL,
 CHECK((state='pending_enrollment' AND password_hash IS NULL AND enrollment_hash IS NOT NULL AND enrollment_expires_at IS NOT NULL)
 OR (state='pending_mfa' AND password_hash IS NOT NULL AND enrollment_hash IS NULL AND enrollment_expires_at IS NULL)
 OR (state='disabled' AND password_hash IS NULL AND enrollment_hash IS NULL AND enrollment_expires_at IS NULL))
);
CREATE TABLE institutional_identity_events (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES institutional_accounts(id),
 actor TEXT NOT NULL, action TEXT NOT NULL, revision INTEGER NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(account_id,revision)
);
CREATE TRIGGER institutional_identity_events_no_update BEFORE UPDATE ON institutional_identity_events BEGIN
 SELECT RAISE(ABORT,'immutable institutional identity event');
END;
CREATE TRIGGER institutional_identity_events_no_delete BEFORE DELETE ON institutional_identity_events BEGIN
 SELECT RAISE(ABORT,'immutable institutional identity event');
END;
CREATE TABLE merchant_security_events (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
 action TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX merchant_security_events_user ON merchant_security_events(user_id,created_at);
CREATE TRIGGER merchant_security_events_no_update BEFORE UPDATE ON merchant_security_events BEGIN
 SELECT RAISE(ABORT,'immutable merchant security event');
END;
CREATE TRIGGER merchant_security_events_no_delete BEFORE DELETE ON merchant_security_events BEGIN
 SELECT RAISE(ABORT,'immutable merchant security event');
END;
