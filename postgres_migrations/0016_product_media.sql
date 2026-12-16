CREATE TABLE product_media_objects (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL, catalogue_id TEXT COLLATE "C" NOT NULL, entry_id TEXT COLLATE "C" NOT NULL,
 png BYTEA NOT NULL CHECK(length(png) BETWEEN 1 AND 524288), width BIGINT NOT NULL CHECK(width BETWEEN 1 AND 1024), height BIGINT NOT NULL CHECK(height BETWEEN 1 AND 1024),
 sha256 TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL,
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);

CREATE INDEX product_media_scope ON product_media_objects(business_id,catalogue_id,entry_id);

CREATE FUNCTION trg_product_media_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable image' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER product_media_immutable BEFORE UPDATE ON product_media_objects FOR EACH ROW EXECUTE FUNCTION trg_product_media_immutable();

CREATE FUNCTION trg_product_media_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable image' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER product_media_no_delete BEFORE DELETE ON product_media_objects FOR EACH ROW EXECUTE FUNCTION trg_product_media_no_delete();
