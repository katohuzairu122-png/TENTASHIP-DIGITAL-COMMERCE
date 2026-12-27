CREATE TABLE product_media_r2 (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL, r2_key TEXT COLLATE "C" NOT NULL CHECK(length(r2_key)=64),
 size_bytes BIGINT NOT NULL CHECK(TRUE AND size_bytes BETWEEN 1 AND 524288), created_at BIGINT NOT NULL,
 FOREIGN KEY(id) REFERENCES product_media_objects(id) ON DELETE CASCADE
);

CREATE INDEX product_media_r2_key ON product_media_r2(r2_key);

CREATE FUNCTION trg_product_media_r2_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable image' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER product_media_r2_immutable BEFORE UPDATE ON product_media_r2 FOR EACH ROW EXECUTE FUNCTION trg_product_media_r2_immutable();

CREATE TABLE capacity_usage (
 resource TEXT COLLATE "C" PRIMARY KEY CHECK(resource IN ('profiles','entries','media_bytes','d1_media_bytes')),
 used BIGINT NOT NULL CHECK(TRUE AND used>=0)
);

INSERT INTO capacity_usage SELECT 'profiles',COUNT(*) FROM pcom_profiles;

INSERT INTO capacity_usage SELECT 'entries',COUNT(*) FROM catalogue_entries e WHERE NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id AND x.state='archived');

INSERT INTO capacity_usage SELECT 'media_bytes',COALESCE(SUM(length(png)),0) FROM product_media_objects;

INSERT INTO capacity_usage SELECT 'd1_media_bytes',COALESCE(SUM(length(png)),0) FROM product_media_objects;

CREATE FUNCTION trg_capacity_profiles_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
UPDATE capacity_usage SET used=used+1 WHERE resource='profiles';
RETURN NEW;
END;
$$;
CREATE TRIGGER capacity_profiles_insert AFTER INSERT ON pcom_profiles FOR EACH ROW EXECUTE FUNCTION trg_capacity_profiles_insert();

CREATE FUNCTION trg_capacity_profiles_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
UPDATE capacity_usage SET used=MAX(0,used-1) WHERE resource='profiles';
RETURN OLD;
END;
$$;
CREATE TRIGGER capacity_profiles_delete AFTER DELETE ON pcom_profiles FOR EACH ROW EXECUTE FUNCTION trg_capacity_profiles_delete();

CREATE FUNCTION trg_capacity_entries_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
UPDATE capacity_usage SET used=used+1 WHERE resource='entries';
RETURN NEW;
END;
$$;
CREATE TRIGGER capacity_entries_insert AFTER INSERT ON catalogue_entries FOR EACH ROW EXECUTE FUNCTION trg_capacity_entries_insert();

CREATE FUNCTION trg_capacity_entries_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
UPDATE capacity_usage SET used=MAX(0,used-1) WHERE resource='entries';
RETURN OLD;
END;
$$;
CREATE TRIGGER capacity_entries_delete AFTER DELETE ON catalogue_entries FOR EACH ROW EXECUTE FUNCTION trg_capacity_entries_delete();

CREATE FUNCTION trg_capacity_entries_archive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF NEW.state='archived' THEN
    UPDATE capacity_usage SET used=MAX(0,used-1) WHERE resource='entries';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER capacity_entries_archive AFTER INSERT ON entry_lifecycle FOR EACH ROW EXECUTE FUNCTION trg_capacity_entries_archive();

CREATE FUNCTION trg_capacity_entries_unarchive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF OLD.state='archived' THEN
    UPDATE capacity_usage SET used=used+1 WHERE resource='entries';
END IF;
RETURN OLD;
END;
$$;
CREATE TRIGGER capacity_entries_unarchive AFTER DELETE ON entry_lifecycle FOR EACH ROW EXECUTE FUNCTION trg_capacity_entries_unarchive();

CREATE FUNCTION trg_capacity_media_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
UPDATE capacity_usage SET used=used+CASE WHEN length(NEW.png)=1 THEN 0 ELSE length(NEW.png) END WHERE resource IN ('media_bytes','d1_media_bytes');
RETURN NEW;
END;
$$;
CREATE TRIGGER capacity_media_insert AFTER INSERT ON product_media_objects FOR EACH ROW EXECUTE FUNCTION trg_capacity_media_insert();

CREATE FUNCTION trg_capacity_media_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
UPDATE capacity_usage SET used=MAX(0,used-CASE WHEN length(OLD.png)=1 THEN 0 ELSE length(OLD.png) END) WHERE resource IN ('media_bytes','d1_media_bytes');
RETURN OLD;
END;
$$;
CREATE TRIGGER capacity_media_delete AFTER DELETE ON product_media_objects FOR EACH ROW EXECUTE FUNCTION trg_capacity_media_delete();

CREATE FUNCTION trg_capacity_media_r2_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
UPDATE capacity_usage SET used=used+NEW.size_bytes WHERE resource='media_bytes';
RETURN NEW;
END;
$$;
CREATE TRIGGER capacity_media_r2_insert AFTER INSERT ON product_media_r2 FOR EACH ROW EXECUTE FUNCTION trg_capacity_media_r2_insert();

CREATE FUNCTION trg_capacity_media_r2_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
UPDATE capacity_usage SET used=MAX(0,used-OLD.size_bytes) WHERE resource='media_bytes';
RETURN OLD;
END;
$$;
CREATE TRIGGER capacity_media_r2_delete AFTER DELETE ON product_media_r2 FOR EACH ROW EXECUTE FUNCTION trg_capacity_media_r2_delete();
