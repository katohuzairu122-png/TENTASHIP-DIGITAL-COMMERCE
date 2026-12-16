CREATE TABLE pcom_storefronts (
 business_id TEXT PRIMARY KEY REFERENCES pcom_profiles(business_id),
 catalogue_id TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 current_alias TEXT NOT NULL UNIQUE,
 created_at INTEGER NOT NULL,
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);
CREATE TABLE pcom_storefront_aliases (
 alias TEXT PRIMARY KEY,
 business_id TEXT NOT NULL REFERENCES pcom_storefronts(business_id),
 created_at INTEGER NOT NULL
);
CREATE TRIGGER pcom_alias_no_update BEFORE UPDATE ON pcom_storefront_aliases BEGIN
 SELECT RAISE(ABORT,'storefront aliases immutable');
END;
CREATE TRIGGER pcom_alias_no_delete BEFORE DELETE ON pcom_storefront_aliases BEGIN
 SELECT RAISE(ABORT,'storefront aliases reserved');
END;
CREATE TRIGGER pcom_storefront_binding_immutable BEFORE UPDATE OF business_id,catalogue_id ON pcom_storefronts BEGIN
 SELECT RAISE(ABORT,'storefront binding immutable');
END;
