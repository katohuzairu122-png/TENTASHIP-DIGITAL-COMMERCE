-- NEW-TDC-R04: merchant-controlled WhatsApp contact and business location (no API keys, no paid services) and a private,
-- immutable customer delivery location per delivery order. Coordinates are integer micro-degrees. Nothing here is public
-- unless the owner sets the matching visibility flag; delivery coordinates are never public.
CREATE TABLE business_contacts (
 business_id TEXT PRIMARY KEY REFERENCES pcom_profiles(business_id),
 revision INTEGER NOT NULL CHECK(revision>0),
 whatsapp_e164 TEXT CHECK(whatsapp_e164 IS NULL OR (substr(whatsapp_e164,1,1)='+' AND length(whatsapp_e164) BETWEEN 9 AND 16)),
 show_whatsapp INTEGER NOT NULL CHECK(show_whatsapp IN (0,1)),
 address_text TEXT CHECK(address_text IS NULL OR length(trim(address_text)) BETWEEN 1 AND 200),
 latitude_e6 INTEGER, longitude_e6 INTEGER,
 show_location INTEGER NOT NULL CHECK(show_location IN (0,1)),
 updated_at INTEGER NOT NULL CHECK(typeof(updated_at)='integer' AND updated_at>0),
 CHECK((latitude_e6 IS NULL)=(longitude_e6 IS NULL)),
 CHECK(latitude_e6 IS NULL OR (typeof(latitude_e6)='integer' AND latitude_e6 BETWEEN -90000000 AND 90000000 AND typeof(longitude_e6)='integer' AND longitude_e6 BETWEEN -180000000 AND 180000000)),
 CHECK(show_whatsapp=0 OR whatsapp_e164 IS NOT NULL),
 CHECK(show_location=0 OR address_text IS NOT NULL OR latitude_e6 IS NOT NULL)
);
CREATE TABLE order_delivery_locations (
 business_id TEXT NOT NULL, order_id TEXT NOT NULL,
 latitude_e6 INTEGER NOT NULL CHECK(typeof(latitude_e6)='integer' AND latitude_e6 BETWEEN -90000000 AND 90000000),
 longitude_e6 INTEGER NOT NULL CHECK(typeof(longitude_e6)='integer' AND longitude_e6 BETWEEN -180000000 AND 180000000),
 accuracy_m INTEGER CHECK(accuracy_m IS NULL OR (typeof(accuracy_m)='integer' AND accuracy_m BETWEEN 0 AND 100000)),
 shared_at INTEGER NOT NULL CHECK(typeof(shared_at)='integer' AND shared_at>0),
 PRIMARY KEY(business_id,order_id),
 FOREIGN KEY(business_id,order_id) REFERENCES pcom_checkout_orders(business_id,order_id)
);
CREATE TRIGGER order_delivery_locations_no_update BEFORE UPDATE ON order_delivery_locations BEGIN SELECT RAISE(ABORT,'immutable delivery location'); END;
CREATE TRIGGER order_delivery_locations_no_delete BEFORE DELETE ON order_delivery_locations BEGIN SELECT RAISE(ABORT,'immutable delivery location'); END;
CREATE TRIGGER order_delivery_locations_delivery_only BEFORE INSERT ON order_delivery_locations
WHEN NOT EXISTS(SELECT 1 FROM pcom_checkout_orders x WHERE x.business_id=NEW.business_id AND x.order_id=NEW.order_id AND x.mode='delivery')
BEGIN SELECT RAISE(ABORT,'delivery orders only'); END;
