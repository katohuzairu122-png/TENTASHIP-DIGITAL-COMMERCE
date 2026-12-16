CREATE TABLE catalogues (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id), name TEXT COLLATE "C" NOT NULL,
 industry TEXT COLLATE "C" NOT NULL, revision BIGINT NOT NULL DEFAULT 1 CHECK(revision>0),
 status TEXT COLLATE "C" NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','archived')),
 public_version BIGINT, UNIQUE(business_id,id)
);

CREATE TABLE catalogue_groups (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL, catalogue_id TEXT COLLATE "C" NOT NULL,
 kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('category','collection')), name TEXT COLLATE "C" NOT NULL,
 UNIQUE(business_id,catalogue_id,id),
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);
CREATE UNIQUE INDEX catalogue_groups_nocase_unique ON catalogue_groups (business_id,catalogue_id,kind,tcdc_nocase(name));

CREATE TABLE catalogue_entries (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL, catalogue_id TEXT COLLATE "C" NOT NULL,
 kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('product','service')), name TEXT COLLATE "C" NOT NULL,
 category_id TEXT COLLATE "C", UNIQUE(business_id,catalogue_id,id),
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id),
 FOREIGN KEY(business_id,catalogue_id,category_id) REFERENCES catalogue_groups(business_id,catalogue_id,id)
);

CREATE TABLE catalogue_collection_entries (
 business_id TEXT COLLATE "C" NOT NULL, catalogue_id TEXT COLLATE "C" NOT NULL, collection_id TEXT COLLATE "C" NOT NULL, entry_id TEXT COLLATE "C" NOT NULL,
 PRIMARY KEY(business_id,catalogue_id,collection_id,entry_id),
 FOREIGN KEY(business_id,catalogue_id,collection_id) REFERENCES catalogue_groups(business_id,catalogue_id,id),
 FOREIGN KEY(business_id,catalogue_id,entry_id) REFERENCES catalogue_entries(business_id,catalogue_id,id)
);

CREATE TABLE catalogue_versions (
 business_id TEXT COLLATE "C" NOT NULL, catalogue_id TEXT COLLATE "C" NOT NULL, version BIGINT NOT NULL, snapshot TEXT COLLATE "C" NOT NULL,
 published_at BIGINT NOT NULL, published_by TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 PRIMARY KEY(business_id,catalogue_id,version),
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);

CREATE INDEX catalogues_business ON catalogues(business_id,id);

CREATE FUNCTION trg_catalogue_versions_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable catalogue version' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER catalogue_versions_no_update BEFORE UPDATE ON catalogue_versions FOR EACH ROW EXECUTE FUNCTION trg_catalogue_versions_no_update();

CREATE FUNCTION trg_catalogue_versions_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable catalogue version' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER catalogue_versions_no_delete BEFORE DELETE ON catalogue_versions FOR EACH ROW EXECUTE FUNCTION trg_catalogue_versions_no_delete();
