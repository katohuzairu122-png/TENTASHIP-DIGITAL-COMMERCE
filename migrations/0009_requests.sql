CREATE TABLE request_modes (
 business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('product','appointment','table','room','quote')), enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 PRIMARY KEY(business_id,catalogue_id,kind), FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);
CREATE TABLE booking_resources (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, branch_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('appointment','table','room')), label TEXT NOT NULL,
 UNIQUE(business_id,id), UNIQUE(business_id,branch_id,kind,label COLLATE NOCASE),
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id), FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id)
);
CREATE TABLE commercial_requests (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, branch_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('product','appointment','table','room','quote')),
 destination_kind TEXT NOT NULL, destination_id TEXT NOT NULL, publication_version INTEGER NOT NULL,
 request_hash TEXT NOT NULL UNIQUE, payload_hash TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
 state TEXT NOT NULL CHECK(state IN ('submitted','confirmed','rejected','cancelled','offered','accepted','completed')),
 revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 resource_id TEXT, starts_at INTEGER, ends_at INTEGER, hold_id TEXT REFERENCES inventory_reservations(id), offer TEXT CHECK(offer IS NULL OR json_valid(offer)),
 UNIQUE(business_id,id), FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id), FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id), FOREIGN KEY(business_id,resource_id) REFERENCES booking_resources(business_id,id)
);
CREATE INDEX request_resource_time ON commercial_requests(business_id,resource_id,state,starts_at,ends_at);
CREATE INDEX request_inbox ON commercial_requests(business_id,state,created_at);
CREATE TABLE commercial_request_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, business_id TEXT NOT NULL, request_id TEXT NOT NULL, actor_id TEXT REFERENCES users(id), state TEXT NOT NULL, details TEXT NOT NULL CHECK(json_valid(details)), created_at INTEGER NOT NULL,
 FOREIGN KEY(business_id,request_id) REFERENCES commercial_requests(business_id,id)
);
CREATE TRIGGER request_events_no_update BEFORE UPDATE ON commercial_request_events BEGIN SELECT RAISE(ABORT,'immutable request history'); END;
CREATE TRIGGER request_events_no_delete BEFORE DELETE ON commercial_request_events BEGIN SELECT RAISE(ABORT,'immutable request history'); END;
