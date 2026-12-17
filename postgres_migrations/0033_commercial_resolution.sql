CREATE TABLE delivery_zone_revisions (
 business_id TEXT COLLATE "C" NOT NULL REFERENCES pcom_storefronts(business_id), revision BIGINT NOT NULL CHECK(revision>0),
 zones TEXT COLLATE "C" NOT NULL CHECK(json_valid(zones)), actor_id TEXT COLLATE "C" NOT NULL REFERENCES users(id), created_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,revision)
);

CREATE TABLE checkout_zone_agreements (
 business_id TEXT COLLATE "C" NOT NULL, order_id TEXT COLLATE "C" NOT NULL, zone_code TEXT COLLATE "C" NOT NULL, zone_revision BIGINT NOT NULL,
 PRIMARY KEY(business_id,order_id), FOREIGN KEY(business_id,order_id) REFERENCES pcom_checkout_orders(business_id,order_id),
 FOREIGN KEY(business_id,zone_revision) REFERENCES delivery_zone_revisions(business_id,revision)
);

CREATE TABLE order_return_resolutions (
 business_id TEXT COLLATE "C" NOT NULL, order_id TEXT COLLATE "C" NOT NULL, actor_id TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 evidence TEXT COLLATE "C" NOT NULL CHECK(json_valid(evidence)), fingerprint TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,order_id), FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);

CREATE TABLE mobile_service_destinations (
 business_id TEXT COLLATE "C" NOT NULL, request_id TEXT COLLATE "C" NOT NULL, destination TEXT COLLATE "C" NOT NULL, phone TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,request_id), FOREIGN KEY(business_id,request_id) REFERENCES commercial_requests(business_id,id)
);

CREATE FUNCTION trg_delivery_zone_revisions_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable delivery_zone_revisions' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER delivery_zone_revisions_no_update BEFORE UPDATE ON delivery_zone_revisions FOR EACH ROW EXECUTE FUNCTION trg_delivery_zone_revisions_no_update();

CREATE FUNCTION trg_delivery_zone_revisions_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable delivery_zone_revisions' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER delivery_zone_revisions_no_delete BEFORE DELETE ON delivery_zone_revisions FOR EACH ROW EXECUTE FUNCTION trg_delivery_zone_revisions_no_delete();

CREATE FUNCTION trg_checkout_zone_agreements_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable checkout_zone_agreements' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER checkout_zone_agreements_no_update BEFORE UPDATE ON checkout_zone_agreements FOR EACH ROW EXECUTE FUNCTION trg_checkout_zone_agreements_no_update();

CREATE FUNCTION trg_checkout_zone_agreements_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable checkout_zone_agreements' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER checkout_zone_agreements_no_delete BEFORE DELETE ON checkout_zone_agreements FOR EACH ROW EXECUTE FUNCTION trg_checkout_zone_agreements_no_delete();

CREATE FUNCTION trg_order_return_resolutions_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable order_return_resolutions' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER order_return_resolutions_no_update BEFORE UPDATE ON order_return_resolutions FOR EACH ROW EXECUTE FUNCTION trg_order_return_resolutions_no_update();

CREATE FUNCTION trg_order_return_resolutions_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable order_return_resolutions' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER order_return_resolutions_no_delete BEFORE DELETE ON order_return_resolutions FOR EACH ROW EXECUTE FUNCTION trg_order_return_resolutions_no_delete();

CREATE FUNCTION trg_mobile_service_destinations_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable mobile_service_destinations' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER mobile_service_destinations_no_update BEFORE UPDATE ON mobile_service_destinations FOR EACH ROW EXECUTE FUNCTION trg_mobile_service_destinations_no_update();

CREATE FUNCTION trg_mobile_service_destinations_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable mobile_service_destinations' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER mobile_service_destinations_no_delete BEFORE DELETE ON mobile_service_destinations FOR EACH ROW EXECUTE FUNCTION trg_mobile_service_destinations_no_delete();
