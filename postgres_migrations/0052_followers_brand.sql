CREATE TABLE business_followers (
 business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id),
 key_hash TEXT COLLATE "C" NOT NULL CHECK(length(key_hash)=64),
 created_at BIGINT NOT NULL CHECK(TRUE AND created_at>0),
 PRIMARY KEY(business_id,key_hash)
);

CREATE FUNCTION trg_business_followers_limit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF (SELECT COUNT(*) FROM business_followers WHERE business_id=NEW.business_id)>=100000 THEN RAISE EXCEPTION 'follower limit' USING ERRCODE = '23514'; END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER business_followers_limit BEFORE INSERT ON business_followers FOR EACH ROW EXECUTE FUNCTION trg_business_followers_limit();

CREATE FUNCTION trg_business_followers_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable follower' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER business_followers_immutable BEFORE UPDATE ON business_followers FOR EACH ROW EXECUTE FUNCTION trg_business_followers_immutable();

DROP TRIGGER product_media_guarded_delete ON product_media_objects;
DROP FUNCTION trg_product_media_guarded_delete();

CREATE FUNCTION trg_product_media_guarded_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF OLD.created_at>(EXTRACT(EPOCH FROM clock_timestamp())::bigint)-3600
  OR EXISTS(SELECT 1 FROM product_details d WHERE d.business_id=OLD.business_id AND d.details LIKE '%/media/'||OLD.id||'%')
  OR EXISTS(SELECT 1 FROM storefront_designs s WHERE s.business_id=OLD.business_id AND s.design LIKE '%/media/'||OLD.id||'%')
  OR EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=OLD.business_id AND v.snapshot LIKE '%/media/'||OLD.id||'%')
  OR EXISTS(SELECT 1 FROM publication_reviews r WHERE r.business_id=OLD.business_id AND r.snapshot LIKE '%/media/'||OLD.id||'%') THEN RAISE EXCEPTION 'image in use or too new' USING ERRCODE = '23514'; END IF;
RETURN OLD;
END;
$$;
CREATE TRIGGER product_media_guarded_delete BEFORE DELETE ON product_media_objects FOR EACH ROW EXECUTE FUNCTION trg_product_media_guarded_delete();
