CREATE TABLE commercial_licences (
 business_id TEXT PRIMARY KEY REFERENCES businesses(id),
 plan_id TEXT NOT NULL CHECK(plan_id IN ('starter','growth','white_label','enterprise')),
 plan_version INTEGER NOT NULL CHECK(plan_version=1),
 status TEXT NOT NULL CHECK(status IN ('active','suspended','terminated')),
 starts_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK(expires_at>starts_at),
 revision INTEGER NOT NULL CHECK(revision>0),
 deployment_mode TEXT NOT NULL CHECK(deployment_mode IN ('shared','dedicated_requested'))
);
CREATE TABLE licence_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, business_id TEXT NOT NULL REFERENCES businesses(id),
 revision INTEGER NOT NULL, action TEXT NOT NULL, operator TEXT NOT NULL, reason TEXT NOT NULL,
 snapshot TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(business_id,revision)
);
CREATE TRIGGER licence_events_no_update BEFORE UPDATE ON licence_events BEGIN
 SELECT RAISE(ABORT,'immutable licence event');
END;
CREATE TRIGGER licence_events_no_delete BEFORE DELETE ON licence_events BEGIN
 SELECT RAISE(ABORT,'immutable licence event');
END;
