CREATE TABLE pcom_checkout_settings (
 business_id TEXT PRIMARY KEY REFERENCES pcom_storefronts(business_id),
 revision INTEGER NOT NULL CHECK(revision>0),
 collection INTEGER NOT NULL CHECK(collection IN (0,1)),
 delivery INTEGER NOT NULL CHECK(delivery IN (0,1)),
 updated_at INTEGER NOT NULL
);
CREATE TABLE pcom_checkout_orders (
 business_id TEXT NOT NULL, order_id TEXT NOT NULL,
 settings_revision INTEGER NOT NULL CHECK(settings_revision>0),
 mode TEXT NOT NULL CHECK(mode IN ('collection','delivery')),
 payment_method TEXT NOT NULL CHECK(payment_method IN ('cash_on_collection','cash_on_delivery')),
 currency TEXT NOT NULL, amount_minor INTEGER NOT NULL CHECK(amount_minor>=0),
 customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL, delivery_destination TEXT NOT NULL,
 consent_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,order_id),
 FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id),
 CHECK((mode='collection' AND payment_method='cash_on_collection' AND delivery_destination='') OR (mode='delivery' AND payment_method='cash_on_delivery' AND length(delivery_destination)>0))
);
CREATE TRIGGER pcom_checkout_immutable BEFORE UPDATE ON pcom_checkout_orders BEGIN
 SELECT RAISE(ABORT,'checkout consent immutable');
END;
CREATE TRIGGER pcom_checkout_no_delete BEFORE DELETE ON pcom_checkout_orders BEGIN
 SELECT RAISE(ABORT,'checkout consent immutable');
END;
CREATE TABLE pcom_fulfilment_progress (
 business_id TEXT NOT NULL, order_id TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','ready','dispatched','completed','cancelled')),
 revision INTEGER NOT NULL CHECK(revision>0), updated_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,order_id),
 FOREIGN KEY(business_id,order_id) REFERENCES pcom_checkout_orders(business_id,order_id)
);
CREATE TABLE pcom_fulfilment_events (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, order_id TEXT NOT NULL,
 revision INTEGER NOT NULL, state TEXT NOT NULL, actor_id TEXT REFERENCES users(id), created_at INTEGER NOT NULL,
 UNIQUE(business_id,order_id,revision), FOREIGN KEY(business_id,order_id) REFERENCES pcom_fulfilment_progress(business_id,order_id)
);
CREATE TRIGGER pcom_fulfilment_events_no_update BEFORE UPDATE ON pcom_fulfilment_events BEGIN
 SELECT RAISE(ABORT,'fulfilment history immutable');
END;
CREATE TRIGGER pcom_fulfilment_events_no_delete BEFORE DELETE ON pcom_fulfilment_events BEGIN
 SELECT RAISE(ABORT,'fulfilment history immutable');
END;
