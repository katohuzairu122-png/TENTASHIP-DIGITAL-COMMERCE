CREATE TABLE order_settings (
 business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 PRIMARY KEY(business_id,catalogue_id), FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);
CREATE TABLE commerce_orders (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, branch_id TEXT,
 destination_kind TEXT NOT NULL CHECK(destination_kind IN ('store','q')), destination_id TEXT NOT NULL,
 publication_version INTEGER NOT NULL, request_hash TEXT NOT NULL UNIQUE, payload_hash TEXT NOT NULL,
 snapshot TEXT NOT NULL CHECK(json_valid(snapshot)), context_label TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('submitted','accepted','rejected','in_progress','ready','fulfilled','cancelled')),
 revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(business_id,id), FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id), FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id)
);
CREATE INDEX commerce_order_inbox ON commerce_orders(business_id,state,created_at,id);
CREATE TABLE commerce_order_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, business_id TEXT NOT NULL, order_id TEXT NOT NULL,
 actor_id TEXT REFERENCES users(id), state TEXT NOT NULL, created_at INTEGER NOT NULL,
 FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);
CREATE TRIGGER commerce_order_events_no_update BEFORE UPDATE ON commerce_order_events BEGIN SELECT RAISE(ABORT,'immutable order history'); END;
CREATE TRIGGER commerce_order_events_no_delete BEFORE DELETE ON commerce_order_events BEGIN SELECT RAISE(ABORT,'immutable order history'); END;
