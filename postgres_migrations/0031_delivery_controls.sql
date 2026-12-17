CREATE TABLE pcom_delivery_fee_rules (
 business_id TEXT COLLATE "C" NOT NULL REFERENCES pcom_storefronts(business_id), revision BIGINT NOT NULL CHECK(revision>0),
 currency TEXT COLLATE "C", amount_minor BIGINT NOT NULL CHECK(amount_minor BETWEEN 0 AND 1000000000000), created_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,revision), CHECK((amount_minor=0 AND currency IS NULL) OR (amount_minor>0 AND currency IS NOT NULL))
);

CREATE TABLE pcom_delivery_failures (
 business_id TEXT COLLATE "C" NOT NULL, order_id TEXT COLLATE "C" NOT NULL, revision BIGINT NOT NULL CHECK(revision>0),
 reason_code TEXT COLLATE "C" NOT NULL CHECK(reason_code IN ('recipient_unavailable','address_unreachable','transport_issue','other')),
 actor_id TEXT COLLATE "C" NOT NULL REFERENCES users(id), created_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,order_id,revision), FOREIGN KEY(business_id,order_id) REFERENCES pcom_checkout_orders(business_id,order_id)
);

CREATE FUNCTION trg_pcom_delivery_fee_rules_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable delivery fee rule' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_delivery_fee_rules_no_update BEFORE UPDATE ON pcom_delivery_fee_rules FOR EACH ROW EXECUTE FUNCTION trg_pcom_delivery_fee_rules_no_update();

CREATE FUNCTION trg_pcom_delivery_fee_rules_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable delivery fee rule' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER pcom_delivery_fee_rules_no_delete BEFORE DELETE ON pcom_delivery_fee_rules FOR EACH ROW EXECUTE FUNCTION trg_pcom_delivery_fee_rules_no_delete();

CREATE FUNCTION trg_pcom_delivery_failures_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable delivery failure' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_delivery_failures_no_update BEFORE UPDATE ON pcom_delivery_failures FOR EACH ROW EXECUTE FUNCTION trg_pcom_delivery_failures_no_update();

CREATE FUNCTION trg_pcom_delivery_failures_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable delivery failure' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER pcom_delivery_failures_no_delete BEFORE DELETE ON pcom_delivery_failures FOR EACH ROW EXECUTE FUNCTION trg_pcom_delivery_failures_no_delete();
