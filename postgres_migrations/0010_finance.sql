CREATE TABLE order_fulfilment (
 business_id TEXT COLLATE "C" NOT NULL, order_id TEXT COLLATE "C" NOT NULL, mode TEXT COLLATE "C" NOT NULL CHECK(mode IN ('collection','delivery','on_premises')), revision BIGINT NOT NULL CHECK(revision>0), updated_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,order_id), FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);

CREATE TABLE order_finance_events (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL, order_id TEXT COLLATE "C" NOT NULL, actor_id TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 event_kind TEXT COLLATE "C" NOT NULL CHECK(event_kind IN ('offline_receipt','offline_refund')), amount_minor BIGINT NOT NULL CHECK(amount_minor>0), currency TEXT COLLATE "C" NOT NULL,
 request_key TEXT COLLATE "C" NOT NULL, fingerprint TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL,
 UNIQUE(business_id,request_key), FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);

CREATE INDEX order_finance_lookup ON order_finance_events(business_id,order_id,created_at);

CREATE FUNCTION trg_order_finance_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable finance journal' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER order_finance_no_update BEFORE UPDATE ON order_finance_events FOR EACH ROW EXECUTE FUNCTION trg_order_finance_no_update();

CREATE FUNCTION trg_order_finance_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable finance journal' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER order_finance_no_delete BEFORE DELETE ON order_finance_events FOR EACH ROW EXECUTE FUNCTION trg_order_finance_no_delete();
