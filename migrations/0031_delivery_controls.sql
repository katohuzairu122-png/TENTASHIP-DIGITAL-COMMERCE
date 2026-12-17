CREATE TABLE pcom_delivery_fee_rules (
 business_id TEXT NOT NULL REFERENCES pcom_storefronts(business_id), revision INTEGER NOT NULL CHECK(revision>0),
 currency TEXT, amount_minor INTEGER NOT NULL CHECK(amount_minor BETWEEN 0 AND 1000000000000), created_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,revision), CHECK((amount_minor=0 AND currency IS NULL) OR (amount_minor>0 AND currency IS NOT NULL))
);
CREATE TABLE pcom_delivery_failures (
 business_id TEXT NOT NULL, order_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 reason_code TEXT NOT NULL CHECK(reason_code IN ('recipient_unavailable','address_unreachable','transport_issue','other')),
 actor_id TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,order_id,revision), FOREIGN KEY(business_id,order_id) REFERENCES pcom_checkout_orders(business_id,order_id)
);
CREATE TRIGGER pcom_delivery_fee_rules_no_update BEFORE UPDATE ON pcom_delivery_fee_rules BEGIN
 SELECT RAISE(ABORT,'immutable delivery fee rule');
END;
CREATE TRIGGER pcom_delivery_fee_rules_no_delete BEFORE DELETE ON pcom_delivery_fee_rules BEGIN
 SELECT RAISE(ABORT,'immutable delivery fee rule');
END;
CREATE TRIGGER pcom_delivery_failures_no_update BEFORE UPDATE ON pcom_delivery_failures BEGIN
 SELECT RAISE(ABORT,'immutable delivery failure');
END;
CREATE TRIGGER pcom_delivery_failures_no_delete BEFORE DELETE ON pcom_delivery_failures BEGIN
 SELECT RAISE(ABORT,'immutable delivery failure');
END;
