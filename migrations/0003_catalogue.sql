CREATE TABLE catalogues (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), name TEXT NOT NULL,
 industry TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','archived')),
 public_version INTEGER, UNIQUE(business_id,id)
);
CREATE TABLE catalogue_groups (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('category','collection')), name TEXT NOT NULL,
 UNIQUE(business_id,catalogue_id,id), UNIQUE(business_id,catalogue_id,kind,name COLLATE NOCASE),
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);
CREATE TABLE catalogue_entries (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('product','service')), name TEXT NOT NULL,
 category_id TEXT, UNIQUE(business_id,catalogue_id,id),
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id),
 FOREIGN KEY(business_id,catalogue_id,category_id) REFERENCES catalogue_groups(business_id,catalogue_id,id)
);
CREATE TABLE catalogue_collection_entries (
 business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, collection_id TEXT NOT NULL, entry_id TEXT NOT NULL,
 PRIMARY KEY(business_id,catalogue_id,collection_id,entry_id),
 FOREIGN KEY(business_id,catalogue_id,collection_id) REFERENCES catalogue_groups(business_id,catalogue_id,id),
 FOREIGN KEY(business_id,catalogue_id,entry_id) REFERENCES catalogue_entries(business_id,catalogue_id,id)
);
CREATE TABLE catalogue_versions (
 business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, version INTEGER NOT NULL, snapshot TEXT NOT NULL,
 published_at INTEGER NOT NULL, published_by TEXT NOT NULL REFERENCES users(id),
 PRIMARY KEY(business_id,catalogue_id,version),
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);
CREATE INDEX catalogues_business ON catalogues(business_id,id);
CREATE TRIGGER catalogue_versions_no_update BEFORE UPDATE ON catalogue_versions BEGIN
 SELECT RAISE(ABORT,'immutable catalogue version');
END;
CREATE TRIGGER catalogue_versions_no_delete BEFORE DELETE ON catalogue_versions BEGIN
 SELECT RAISE(ABORT,'immutable catalogue version');
END;
