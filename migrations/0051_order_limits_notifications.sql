-- TCDC-CUSTOMER-ORDER-R02F / R02K (provisional; additive; nothing is backfilled, no existing row is changed).
-- R02F: per-business open-order cap, enforced by a trigger in the SAME transaction as the order insert, so parallel submissions cannot pass the cap.
--   "Open" = submitted, accepted, in_progress or ready. The default is a proposed value (100) pending Owner review; an owner can set 1..1000 per business.
--   Existing orders are never cancelled or hidden; when a business is over its cap, only NEW orders are refused. Tracking, processing and withdrawal are unchanged.
CREATE TABLE order_limit_default (id INTEGER PRIMARY KEY CHECK(id=1), default_open_limit INTEGER NOT NULL CHECK(typeof(default_open_limit)='integer' AND default_open_limit BETWEEN 1 AND 1000));
INSERT INTO order_limit_default VALUES (1,100);
CREATE TABLE order_limits (
 business_id TEXT PRIMARY KEY REFERENCES businesses(id),
 open_limit INTEGER NOT NULL CHECK(typeof(open_limit)='integer' AND open_limit BETWEEN 1 AND 1000),
 revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>=1),
 updated_by TEXT NOT NULL REFERENCES users(id), updated_at INTEGER NOT NULL
);
CREATE TRIGGER commerce_orders_open_cap BEFORE INSERT ON commerce_orders
WHEN NEW.state IN ('submitted','accepted','in_progress','ready')
 AND (SELECT COUNT(*) FROM commerce_orders o WHERE o.business_id=NEW.business_id AND o.state IN ('submitted','accepted','in_progress','ready'))
     >= COALESCE((SELECT open_limit FROM order_limits WHERE business_id=NEW.business_id),(SELECT default_open_limit FROM order_limit_default WHERE id=1))
BEGIN SELECT RAISE(ABORT,'open_order_limit'); END;

-- R02K: one notification pipeline. Customers stay account-free: a subscription belongs to ONE order and is created with that order's private tracking key.
--   A destination is never used until the holder confirms a one-time code (verified_at). Consent and revocation are timestamps; nothing is marketing.
--   The outbox row is created by a trigger in the same transaction as the order state change (so a committed change always has its event) and is
--   de-duplicated by dedupe_key. Message bodies are rendered at dispatch time from a closed template set; they never contain the tracking key.
CREATE TABLE order_notification_subscriptions (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, order_id TEXT NOT NULL,
 channel TEXT NOT NULL CHECK(channel IN ('email','sms','push')),
 destination TEXT NOT NULL CHECK(length(destination) BETWEEN 3 AND 1200),
 code_hash TEXT CHECK(code_hash IS NULL OR length(code_hash)=64), code_expires_at INTEGER, code_attempts INTEGER NOT NULL DEFAULT 0 CHECK(code_attempts BETWEEN 0 AND 10),
 consent_at INTEGER NOT NULL, verified_at INTEGER, revoked_at INTEGER, created_at INTEGER NOT NULL,
 UNIQUE(order_id,channel), FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);
CREATE TABLE notification_outbox (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, order_id TEXT NOT NULL, subscription_id TEXT NOT NULL REFERENCES order_notification_subscriptions(id),
 channel TEXT NOT NULL CHECK(channel IN ('email','sms','push')),
 event TEXT NOT NULL CHECK(event IN ('accepted','in_progress','ready','fulfilled','rejected','cancelled')),
 dedupe_key TEXT NOT NULL UNIQUE CHECK(length(dedupe_key) BETWEEN 3 AND 200),
 status TEXT NOT NULL CHECK(status IN ('pending','sent','dead','suppressed')) DEFAULT 'pending',
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5), next_attempt_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);
CREATE INDEX notification_outbox_due ON notification_outbox(status,next_attempt_at);
CREATE TABLE notification_receipts (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, outbox_id TEXT NOT NULL REFERENCES notification_outbox(id), attempt INTEGER NOT NULL CHECK(attempt BETWEEN 1 AND 5),
 adapter TEXT NOT NULL CHECK(adapter IN ('synthetic','disabled','resend','provider')),
 outcome TEXT NOT NULL CHECK(outcome IN ('accepted','transient_failure','permanent_failure','channel_disabled','unsubscribed')), created_at INTEGER NOT NULL
);
CREATE TRIGGER notification_receipts_no_update BEFORE UPDATE ON notification_receipts BEGIN SELECT RAISE(ABORT,'immutable notification receipt'); END;
CREATE TRIGGER notification_receipts_no_delete BEFORE DELETE ON notification_receipts BEGIN SELECT RAISE(ABORT,'immutable notification receipt'); END;
CREATE TRIGGER commerce_orders_notify AFTER UPDATE OF state ON commerce_orders
WHEN NEW.state<>OLD.state AND NEW.state IN ('accepted','in_progress','ready','fulfilled','rejected','cancelled')
BEGIN
 INSERT INTO notification_outbox(id,business_id,order_id,subscription_id,channel,event,dedupe_key,status,attempts,next_attempt_at,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),s.business_id,s.order_id,s.id,s.channel,NEW.state,s.id||':'||NEW.state,'pending',0,unixepoch(),unixepoch(),unixepoch()
 FROM order_notification_subscriptions s WHERE s.business_id=NEW.business_id AND s.order_id=NEW.id AND s.verified_at IS NOT NULL AND s.revoked_at IS NULL
 ON CONFLICT(dedupe_key) DO NOTHING;
END;
