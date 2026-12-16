CREATE TABLE order_fulfilment (
 business_id TEXT NOT NULL, order_id TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('collection','delivery','on_premises')), revision INTEGER NOT NULL CHECK(revision>0), updated_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,order_id), FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);
CREATE TABLE order_finance_events (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, order_id TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES users(id),
 event_kind TEXT NOT NULL CHECK(event_kind IN ('offline_receipt','offline_refund')), amount_minor INTEGER NOT NULL CHECK(amount_minor>0), currency TEXT NOT NULL,
 request_key TEXT NOT NULL, fingerprint TEXT NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(business_id,request_key), FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);
CREATE INDEX order_finance_lookup ON order_finance_events(business_id,order_id,created_at);
CREATE TRIGGER order_finance_no_update BEFORE UPDATE ON order_finance_events BEGIN SELECT RAISE(ABORT,'immutable finance journal'); END;
CREATE TRIGGER order_finance_no_delete BEFORE DELETE ON order_finance_events BEGIN SELECT RAISE(ABORT,'immutable finance journal'); END;
