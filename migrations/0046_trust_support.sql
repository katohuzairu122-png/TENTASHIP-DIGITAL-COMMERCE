-- TCDC-MVP-FINAL-01/02/04: business trust, customer cases and platform announcements. Additive only; no existing table is altered.
-- Verification is administrator-controlled and independent of publication approval (0040/0041). Absent row = not verified.
CREATE TABLE business_verification (
 business_id TEXT PRIMARY KEY REFERENCES businesses(id),
 status TEXT NOT NULL CHECK(status IN ('verified','revoked')),
 revision INTEGER NOT NULL CHECK(revision>=1),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 200),
 decided_at INTEGER NOT NULL
);
CREATE TABLE business_verification_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 business_id TEXT NOT NULL REFERENCES businesses(id),
 status TEXT NOT NULL CHECK(status IN ('verified','revoked')),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 200),
 actor TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TRIGGER business_verification_events_no_update BEFORE UPDATE ON business_verification_events BEGIN SELECT RAISE(ABORT,'immutable verification history'); END;
CREATE TRIGGER business_verification_events_no_delete BEFORE DELETE ON business_verification_events BEGIN SELECT RAISE(ABORT,'immutable verification history'); END;
-- Opening hours are informational, shown to customers; they never block order acceptance.
CREATE TABLE business_hours (
 business_id TEXT PRIMARY KEY REFERENCES businesses(id),
 revision INTEGER NOT NULL CHECK(revision>=1),
 hours TEXT NOT NULL CHECK(json_valid(hours) AND length(hours)<=2000),
 updated_at INTEGER NOT NULL
);
-- Public reports about a published business or one of its products. No reporter identity is stored.
CREATE TABLE trust_reports (
 id TEXT PRIMARY KEY,
 business_id TEXT NOT NULL REFERENCES businesses(id),
 entry_id TEXT,
 target TEXT NOT NULL CHECK(target IN ('business','product')),
 reason TEXT NOT NULL CHECK(reason IN ('fraud','misleading','prohibited','offensive','other')),
 detail TEXT NOT NULL CHECK(length(detail)<=500),
 status TEXT NOT NULL CHECK(status IN ('open','actioned','dismissed')),
 revision INTEGER NOT NULL CHECK(revision>=1),
 created_at INTEGER NOT NULL,
 decided_at INTEGER,
 decision_reason TEXT CHECK(decision_reason IS NULL OR length(decision_reason)<=200),
 CHECK((target='product')=(entry_id IS NOT NULL))
);
CREATE INDEX trust_reports_open ON trust_reports(status,created_at);
CREATE INDEX trust_reports_business ON trust_reports(business_id,status);
-- Customer cases about one order or booking. The customer's case key is shown once and stored only as a hash.
CREATE TABLE disputes (
 id TEXT PRIMARY KEY,
 business_id TEXT NOT NULL REFERENCES businesses(id),
 kind TEXT NOT NULL CHECK(kind IN ('order','booking')),
 subject_id TEXT NOT NULL,
 reason TEXT NOT NULL CHECK(reason IN ('missing_items','incorrect_items','not_received','service_not_provided','quality','other')),
 key_hash TEXT NOT NULL UNIQUE,
 status TEXT NOT NULL CHECK(status IN ('open','merchant_responded','escalated','resolved','closed')),
 revision INTEGER NOT NULL CHECK(revision>=1),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 UNIQUE(business_id,kind,subject_id)
);
CREATE INDEX disputes_status ON disputes(status,updated_at);
CREATE INDEX disputes_business ON disputes(business_id,status,updated_at);
CREATE TABLE dispute_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 dispute_id TEXT NOT NULL REFERENCES disputes(id),
 actor TEXT NOT NULL CHECK(actor IN ('customer','merchant','administrator')),
 action TEXT NOT NULL CHECK(action IN ('opened','message','merchant_response','escalated','resolved','closed')),
 body TEXT NOT NULL CHECK(length(body)<=1000),
 created_at INTEGER NOT NULL
);
CREATE INDEX dispute_events_case ON dispute_events(dispute_id,seq);
CREATE TRIGGER dispute_events_no_update BEFORE UPDATE ON dispute_events BEGIN SELECT RAISE(ABORT,'immutable case history'); END;
CREATE TRIGGER dispute_events_no_delete BEFORE DELETE ON dispute_events BEGIN SELECT RAISE(ABORT,'immutable case history'); END;
-- Platform announcements for businesses, customers or everyone. Plain text only; withdrawing never deletes history.
CREATE TABLE platform_announcements (
 id TEXT PRIMARY KEY,
 audience TEXT NOT NULL CHECK(audience IN ('all','businesses','customers')),
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
 body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 1000),
 status TEXT NOT NULL CHECK(status IN ('draft','published','withdrawn')),
 revision INTEGER NOT NULL CHECK(revision>=1),
 created_at INTEGER NOT NULL,
 published_at INTEGER,
 withdrawn_at INTEGER
);
CREATE INDEX announcements_live ON platform_announcements(status,audience,published_at);
CREATE TABLE platform_announcement_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 announcement_id TEXT NOT NULL REFERENCES platform_announcements(id),
 action TEXT NOT NULL CHECK(action IN ('created','published','withdrawn')),
 actor TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TRIGGER platform_announcement_events_no_update BEFORE UPDATE ON platform_announcement_events BEGIN SELECT RAISE(ABORT,'immutable announcement history'); END;
CREATE TRIGGER platform_announcement_events_no_delete BEFORE DELETE ON platform_announcement_events BEGIN SELECT RAISE(ABORT,'immutable announcement history'); END;
