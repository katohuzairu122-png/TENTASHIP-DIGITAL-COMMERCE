CREATE TABLE product_media_objects (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, entry_id TEXT NOT NULL,
 png BLOB NOT NULL CHECK(length(png) BETWEEN 1 AND 524288), width INTEGER NOT NULL CHECK(width BETWEEN 1 AND 1024), height INTEGER NOT NULL CHECK(height BETWEEN 1 AND 1024),
 sha256 TEXT NOT NULL, created_at INTEGER NOT NULL,
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);
CREATE INDEX product_media_scope ON product_media_objects(business_id,catalogue_id,entry_id);
CREATE TRIGGER product_media_immutable BEFORE UPDATE ON product_media_objects BEGIN SELECT RAISE(ABORT,'immutable image'); END;
CREATE TRIGGER product_media_no_delete BEFORE DELETE ON product_media_objects BEGIN SELECT RAISE(ABORT,'immutable image'); END;
