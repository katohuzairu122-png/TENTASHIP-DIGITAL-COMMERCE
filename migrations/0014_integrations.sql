CREATE TABLE integration_keys (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id),
 label TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('api','pos')),
 scope TEXT NOT NULL CHECK(scope IN ('orders:read','events:read')),
 token_hash TEXT NOT NULL UNIQUE, created_by TEXT NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER,
 CHECK(expires_at>created_at)
);
CREATE INDEX integration_keys_business ON integration_keys(business_id,id);
CREATE TABLE integration_drafts (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id),
 kind TEXT NOT NULL CHECK(kind IN ('webhook','domain','website','loyalty','studio')),
 target TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL REFERENCES users(id),
 UNIQUE(business_id,kind,target)
);
CREATE INDEX integration_drafts_business ON integration_drafts(business_id,id);
CREATE INDEX commerce_order_events_business_seq ON commerce_order_events(business_id,seq);
