CREATE TABLE pcom_storefronts (
 business_id TEXT COLLATE "C" PRIMARY KEY REFERENCES pcom_profiles(business_id),
 catalogue_id TEXT COLLATE "C" NOT NULL,
 revision BIGINT NOT NULL DEFAULT 1 CHECK(revision>0),
 current_alias TEXT COLLATE "C" NOT NULL UNIQUE,
 created_at BIGINT NOT NULL,
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);

CREATE TABLE pcom_storefront_aliases (
 alias TEXT COLLATE "C" PRIMARY KEY,
 business_id TEXT COLLATE "C" NOT NULL REFERENCES pcom_storefronts(business_id),
 created_at BIGINT NOT NULL
);

CREATE FUNCTION trg_pcom_alias_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'storefront aliases immutable' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_alias_no_update BEFORE UPDATE ON pcom_storefront_aliases FOR EACH ROW EXECUTE FUNCTION trg_pcom_alias_no_update();

CREATE FUNCTION trg_pcom_alias_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'storefront aliases reserved' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER pcom_alias_no_delete BEFORE DELETE ON pcom_storefront_aliases FOR EACH ROW EXECUTE FUNCTION trg_pcom_alias_no_delete();

CREATE FUNCTION trg_pcom_storefront_binding_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'storefront binding immutable' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_storefront_binding_immutable BEFORE UPDATE OF business_id,catalogue_id ON pcom_storefronts FOR EACH ROW EXECUTE FUNCTION trg_pcom_storefront_binding_immutable();
