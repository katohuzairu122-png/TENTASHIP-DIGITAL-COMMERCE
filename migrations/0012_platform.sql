CREATE TABLE platform_credentials (
 id TEXT PRIMARY KEY, label TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('operator','auditor')),
 token_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL, revoked_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE platform_controls (
 id INTEGER PRIMARY KEY CHECK(id=1), orders_paused INTEGER NOT NULL CHECK(orders_paused IN (0,1)),
 requests_paused INTEGER NOT NULL CHECK(requests_paused IN (0,1)), revision INTEGER NOT NULL CHECK(revision>=0)
);
INSERT INTO platform_controls VALUES (1,0,0,0);
CREATE TABLE business_governance (
 business_id TEXT PRIMARY KEY REFERENCES businesses(id), state TEXT NOT NULL CHECK(state IN ('normal','review','paused')),
 revision INTEGER NOT NULL CHECK(revision>0), updated_at INTEGER NOT NULL
);
CREATE TABLE platform_incidents (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, severity TEXT NOT NULL CHECK(severity IN ('low','medium','high','critical')),
 state TEXT NOT NULL CHECK(state IN ('open','resolved')), revision INTEGER NOT NULL CHECK(revision>0), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE platform_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL,
 reason TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TRIGGER platform_events_no_update BEFORE UPDATE ON platform_events BEGIN
 SELECT RAISE(ABORT,'immutable platform event');
END;
CREATE TRIGGER platform_events_no_delete BEFORE DELETE ON platform_events BEGIN
 SELECT RAISE(ABORT,'immutable platform event');
END;
