DROP TRIGGER product_media_no_delete ON product_media_objects;
DROP FUNCTION trg_product_media_no_delete();

CREATE FUNCTION trg_product_media_guarded_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF OLD.created_at>(EXTRACT(EPOCH FROM clock_timestamp())::bigint)-3600
  OR EXISTS(SELECT 1 FROM product_details d WHERE d.business_id=OLD.business_id AND d.details LIKE '%/media/'||OLD.id||'%')
  OR EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=OLD.business_id AND v.snapshot LIKE '%/media/'||OLD.id||'%')
  OR EXISTS(SELECT 1 FROM publication_reviews r WHERE r.business_id=OLD.business_id AND r.snapshot LIKE '%/media/'||OLD.id||'%') THEN RAISE EXCEPTION 'image in use or too new' USING ERRCODE = '23514'; END IF;
RETURN OLD;
END;
$$;
CREATE TRIGGER product_media_guarded_delete BEFORE DELETE ON product_media_objects FOR EACH ROW EXECUTE FUNCTION trg_product_media_guarded_delete();
