CREATE TABLE licence_policy (
 id INTEGER PRIMARY KEY CHECK(id=1), strict INTEGER NOT NULL CHECK(strict IN (0,1)), revision INTEGER NOT NULL CHECK(revision>=0)
);
INSERT INTO licence_policy VALUES (1,0,0);
CREATE TABLE subscription_rehearsals (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), licence_revision INTEGER NOT NULL,
 reference TEXT NOT NULL, currency TEXT NOT NULL, expected_minor INTEGER NOT NULL CHECK(expected_minor>=0),
 observed_minor INTEGER NOT NULL CHECK(observed_minor>=0), operator TEXT NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(business_id,reference), FOREIGN KEY(business_id,licence_revision) REFERENCES licence_events(business_id,revision)
);
CREATE TRIGGER subscription_rehearsals_no_update BEFORE UPDATE ON subscription_rehearsals BEGIN
 SELECT RAISE(ABORT,'immutable subscription rehearsal');
END;
CREATE TRIGGER subscription_rehearsals_no_delete BEFORE DELETE ON subscription_rehearsals BEGIN
 SELECT RAISE(ABORT,'immutable subscription rehearsal');
END;
CREATE TABLE deployment_drafts (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), licence_revision INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('white_label','dedicated')), label TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL,
 UNIQUE(business_id,licence_revision,kind), FOREIGN KEY(business_id,licence_revision) REFERENCES licence_events(business_id,revision)
);
