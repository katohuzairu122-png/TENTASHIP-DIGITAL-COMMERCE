CREATE TABLE capacity_usage (
 resource TEXT COLLATE "C" PRIMARY KEY CHECK(resource IN ('profiles','entries','media_bytes')),
 used BIGINT NOT NULL CHECK(TRUE AND used>=0)
);

INSERT INTO capacity_usage SELECT 'profiles',COUNT(*) FROM pcom_profiles;

INSERT INTO capacity_usage SELECT 'entries',COUNT(*) FROM catalogue_entries e WHERE NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id AND x.state='archived');

INSERT INTO capacity_usage SELECT 'media_bytes',COALESCE(SUM(length(png)),0) FROM product_media_objects;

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
UPDATE capacity_usage SET used=used+length(NEW.png) WHERE resource='media_bytes';
RETURN NEW;
END;
$$;
CREATE TRIGGER capacity_media_insert AFTER INSERT ON product_media_objects FOR EACH ROW EXECUTE FUNCTION trg_capacity_media_insert();

CREATE FUNCTION trg_capacity_media_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
UPDATE capacity_usage SET used=MAX(0,used-length(OLD.png)) WHERE resource='media_bytes';
RETURN OLD;
END;
$$;
CREATE TRIGGER capacity_media_delete AFTER DELETE ON product_media_objects FOR EACH ROW EXECUTE FUNCTION trg_capacity_media_delete();
