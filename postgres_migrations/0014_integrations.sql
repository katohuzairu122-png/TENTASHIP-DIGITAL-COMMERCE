CREATE TABLE integration_keys (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id),
 label TEXT COLLATE "C" NOT NULL, kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('api','pos')),
 scope TEXT COLLATE "C" NOT NULL CHECK(scope IN ('orders:read','events:read')),
 token_hash TEXT COLLATE "C" NOT NULL UNIQUE, created_by TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, revoked_at BIGINT,
 CHECK(expires_at>created_at)
);

CREATE INDEX integration_keys_business ON integration_keys(business_id,id);

CREATE TABLE integration_drafts (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id),
 kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('webhook','domain','website','loyalty','studio')),
 target TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL, created_by TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 UNIQUE(business_id,kind,target)
);

CREATE INDEX integration_drafts_business ON integration_drafts(business_id,id);

CREATE INDEX commerce_order_events_business_seq ON commerce_order_events(business_id,seq);
