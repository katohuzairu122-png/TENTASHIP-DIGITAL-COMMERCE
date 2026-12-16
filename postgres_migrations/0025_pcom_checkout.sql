CREATE TABLE pcom_checkout_settings (
 business_id TEXT COLLATE "C" PRIMARY KEY REFERENCES pcom_storefronts(business_id),
 revision BIGINT NOT NULL CHECK(revision>0),
 collection BIGINT NOT NULL CHECK(collection IN (0,1)),
 delivery BIGINT NOT NULL CHECK(delivery IN (0,1)),
 updated_at BIGINT NOT NULL
);

CREATE TABLE pcom_checkout_orders (
 business_id TEXT COLLATE "C" NOT NULL, order_id TEXT COLLATE "C" NOT NULL,
 settings_revision BIGINT NOT NULL CHECK(settings_revision>0),
 mode TEXT COLLATE "C" NOT NULL CHECK(mode IN ('collection','delivery')),
 payment_method TEXT COLLATE "C" NOT NULL CHECK(payment_method IN ('cash_on_collection','cash_on_delivery')),
 currency TEXT COLLATE "C" NOT NULL, amount_minor BIGINT NOT NULL CHECK(amount_minor>=0),
 customer_name TEXT COLLATE "C" NOT NULL, customer_phone TEXT COLLATE "C" NOT NULL, delivery_destination TEXT COLLATE "C" NOT NULL,
 consent_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,order_id),
 FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id),
 CHECK((mode='collection' AND payment_method='cash_on_collection' AND delivery_destination='') OR (mode='delivery' AND payment_method='cash_on_delivery' AND length(delivery_destination)>0))
);

CREATE FUNCTION trg_pcom_checkout_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'checkout consent immutable' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_checkout_immutable BEFORE UPDATE ON pcom_checkout_orders FOR EACH ROW EXECUTE FUNCTION trg_pcom_checkout_immutable();

CREATE FUNCTION trg_pcom_checkout_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'checkout consent immutable' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER pcom_checkout_no_delete BEFORE DELETE ON pcom_checkout_orders FOR EACH ROW EXECUTE FUNCTION trg_pcom_checkout_no_delete();

CREATE TABLE pcom_fulfilment_progress (
 business_id TEXT COLLATE "C" NOT NULL, order_id TEXT COLLATE "C" NOT NULL,
 state TEXT COLLATE "C" NOT NULL CHECK(state IN ('pending','ready','dispatched','completed','cancelled')),
 revision BIGINT NOT NULL CHECK(revision>0), updated_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,order_id),
 FOREIGN KEY(business_id,order_id) REFERENCES pcom_checkout_orders(business_id,order_id)
);

CREATE TABLE pcom_fulfilment_events (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL, order_id TEXT COLLATE "C" NOT NULL,
 revision BIGINT NOT NULL, state TEXT COLLATE "C" NOT NULL, actor_id TEXT COLLATE "C" REFERENCES users(id), created_at BIGINT NOT NULL,
 UNIQUE(business_id,order_id,revision), FOREIGN KEY(business_id,order_id) REFERENCES pcom_fulfilment_progress(business_id,order_id)
);

CREATE FUNCTION trg_pcom_fulfilment_events_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'fulfilment history immutable' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_fulfilment_events_no_update BEFORE UPDATE ON pcom_fulfilment_events FOR EACH ROW EXECUTE FUNCTION trg_pcom_fulfilment_events_no_update();

CREATE FUNCTION trg_pcom_fulfilment_events_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'fulfilment history immutable' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER pcom_fulfilment_events_no_delete BEFORE DELETE ON pcom_fulfilment_events FOR EACH ROW EXECUTE FUNCTION trg_pcom_fulfilment_events_no_delete();
