CREATE TABLE business_contacts (
 business_id TEXT COLLATE "C" PRIMARY KEY REFERENCES pcom_profiles(business_id),
 revision BIGINT NOT NULL CHECK(revision>0),
 whatsapp_e164 TEXT COLLATE "C" CHECK(whatsapp_e164 IS NULL OR (substr(whatsapp_e164,1,1)='+' AND length(whatsapp_e164) BETWEEN 9 AND 16)),
 show_whatsapp BIGINT NOT NULL CHECK(show_whatsapp IN (0,1)),
 address_text TEXT COLLATE "C" CHECK(address_text IS NULL OR length(trim(address_text)) BETWEEN 1 AND 200),
 latitude_e6 BIGINT, longitude_e6 BIGINT,
 show_location BIGINT NOT NULL CHECK(show_location IN (0,1)),
 updated_at BIGINT NOT NULL CHECK(TRUE AND updated_at>0),
 CHECK((latitude_e6 IS NULL)=(longitude_e6 IS NULL)),
 CHECK(latitude_e6 IS NULL OR (TRUE AND latitude_e6 BETWEEN -90000000 AND 90000000 AND TRUE AND longitude_e6 BETWEEN -180000000 AND 180000000)),
 CHECK(show_whatsapp=0 OR whatsapp_e164 IS NOT NULL),
 CHECK(show_location=0 OR address_text IS NOT NULL OR latitude_e6 IS NOT NULL)
);

CREATE TABLE order_delivery_locations (
 business_id TEXT COLLATE "C" NOT NULL, order_id TEXT COLLATE "C" NOT NULL,
 latitude_e6 BIGINT NOT NULL CHECK(TRUE AND latitude_e6 BETWEEN -90000000 AND 90000000),
 longitude_e6 BIGINT NOT NULL CHECK(TRUE AND longitude_e6 BETWEEN -180000000 AND 180000000),
 accuracy_m BIGINT CHECK(accuracy_m IS NULL OR (TRUE AND accuracy_m BETWEEN 0 AND 100000)),
 shared_at BIGINT NOT NULL CHECK(TRUE AND shared_at>0),
 PRIMARY KEY(business_id,order_id),
 FOREIGN KEY(business_id,order_id) REFERENCES pcom_checkout_orders(business_id,order_id)
);

CREATE FUNCTION trg_order_delivery_locations_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable delivery location' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER order_delivery_locations_no_update BEFORE UPDATE ON order_delivery_locations FOR EACH ROW EXECUTE FUNCTION trg_order_delivery_locations_no_update();

CREATE FUNCTION trg_order_delivery_locations_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable delivery location' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER order_delivery_locations_no_delete BEFORE DELETE ON order_delivery_locations FOR EACH ROW EXECUTE FUNCTION trg_order_delivery_locations_no_delete();

CREATE FUNCTION trg_order_delivery_locations_delivery_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF NOT EXISTS(SELECT 1 FROM pcom_checkout_orders x WHERE x.business_id=NEW.business_id AND x.order_id=NEW.order_id AND x.mode='delivery') THEN
    RAISE EXCEPTION 'delivery orders only' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER order_delivery_locations_delivery_only BEFORE INSERT ON order_delivery_locations FOR EACH ROW EXECUTE FUNCTION trg_order_delivery_locations_delivery_only();
