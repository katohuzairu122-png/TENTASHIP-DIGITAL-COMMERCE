-- TCDC-PRODUCTION-FINAL-R02: O(1) platform capacity counters so resource ceilings can be enforced atomically and cheaply.
-- Counters are derived from the authoritative tables by triggers in the same transaction as the change; they are NOT a Cloudflare billing cap.
-- Entries count excludes archived entries so archival reduces usage; archived rows are retained. Ceilings and thresholds are NOT stored here
-- (they are runtime configuration); this migration records usage only. No data is changed or removed.
-- R03B media custody: new binary media is canonical in R2. product_media_objects keeps the metadata row (id, scope, dimensions, digest) with a 1-byte
-- placeholder in png (never a real image: real PNGs are longer); product_media_r2 records the private R2 object key and exact size. Absence of an
-- r2 row means the bytes are canonical in D1 (every row created before this migration). Rows are immutable; deleting the metadata row cascades.
CREATE TABLE product_media_r2 (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, r2_key TEXT NOT NULL CHECK(length(r2_key)=64),
 size_bytes INTEGER NOT NULL CHECK(typeof(size_bytes)='integer' AND size_bytes BETWEEN 1 AND 524288), created_at INTEGER NOT NULL,
 FOREIGN KEY(id) REFERENCES product_media_objects(id) ON DELETE CASCADE
);
CREATE INDEX product_media_r2_key ON product_media_r2(r2_key);
CREATE TRIGGER product_media_r2_immutable BEFORE UPDATE ON product_media_r2 BEGIN SELECT RAISE(ABORT,'immutable image'); END;
CREATE TABLE capacity_usage (
 resource TEXT PRIMARY KEY CHECK(resource IN ('profiles','entries','media_bytes','d1_media_bytes')),
 used INTEGER NOT NULL CHECK(typeof(used)='integer' AND used>=0)
);
INSERT INTO capacity_usage SELECT 'profiles',COUNT(*) FROM pcom_profiles;
INSERT INTO capacity_usage SELECT 'entries',COUNT(*) FROM catalogue_entries e WHERE NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id AND x.state='archived');
INSERT INTO capacity_usage SELECT 'media_bytes',COALESCE(SUM(length(png)),0) FROM product_media_objects;
INSERT INTO capacity_usage SELECT 'd1_media_bytes',COALESCE(SUM(length(png)),0) FROM product_media_objects;
CREATE TRIGGER capacity_profiles_insert AFTER INSERT ON pcom_profiles BEGIN UPDATE capacity_usage SET used=used+1 WHERE resource='profiles'; END;
CREATE TRIGGER capacity_profiles_delete AFTER DELETE ON pcom_profiles BEGIN UPDATE capacity_usage SET used=MAX(0,used-1) WHERE resource='profiles'; END;
CREATE TRIGGER capacity_entries_insert AFTER INSERT ON catalogue_entries BEGIN UPDATE capacity_usage SET used=used+1 WHERE resource='entries'; END;
CREATE TRIGGER capacity_entries_delete AFTER DELETE ON catalogue_entries BEGIN UPDATE capacity_usage SET used=MAX(0,used-1) WHERE resource='entries'; END;
CREATE TRIGGER capacity_entries_archive AFTER INSERT ON entry_lifecycle WHEN NEW.state='archived' BEGIN UPDATE capacity_usage SET used=MAX(0,used-1) WHERE resource='entries'; END;
CREATE TRIGGER capacity_entries_unarchive AFTER DELETE ON entry_lifecycle WHEN OLD.state='archived' BEGIN UPDATE capacity_usage SET used=used+1 WHERE resource='entries'; END;
CREATE TRIGGER capacity_media_insert AFTER INSERT ON product_media_objects BEGIN UPDATE capacity_usage SET used=used+CASE WHEN length(NEW.png)=1 THEN 0 ELSE length(NEW.png) END WHERE resource IN ('media_bytes','d1_media_bytes'); END;
CREATE TRIGGER capacity_media_delete AFTER DELETE ON product_media_objects BEGIN UPDATE capacity_usage SET used=MAX(0,used-CASE WHEN length(OLD.png)=1 THEN 0 ELSE length(OLD.png) END) WHERE resource IN ('media_bytes','d1_media_bytes'); END;
CREATE TRIGGER capacity_media_r2_insert AFTER INSERT ON product_media_r2 BEGIN UPDATE capacity_usage SET used=used+NEW.size_bytes WHERE resource='media_bytes'; END;
CREATE TRIGGER capacity_media_r2_delete AFTER DELETE ON product_media_r2 BEGIN UPDATE capacity_usage SET used=MAX(0,used-OLD.size_bytes) WHERE resource='media_bytes'; END;
