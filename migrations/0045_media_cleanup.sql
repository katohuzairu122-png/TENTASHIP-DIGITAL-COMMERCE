-- TCDC-UAT-05C: safe cleanup of unreferenced draft images. Image objects stay immutable (UPDATE is still refused). A row may now be
-- deleted ONLY when it is older than one hour and no draft product detail, published or historical catalogue version, or publication
-- review snapshot of the same business mentions its /media/<id> URL. The guard is enforced here so no code path can bypass it.
DROP TRIGGER product_media_no_delete;
CREATE TRIGGER product_media_guarded_delete BEFORE DELETE ON product_media_objects BEGIN
 SELECT RAISE(ABORT,'image in use or too new') WHERE OLD.created_at>unixepoch()-3600
  OR EXISTS(SELECT 1 FROM product_details d WHERE d.business_id=OLD.business_id AND d.details LIKE '%/media/'||OLD.id||'%')
  OR EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=OLD.business_id AND v.snapshot LIKE '%/media/'||OLD.id||'%')
  OR EXISTS(SELECT 1 FROM publication_reviews r WHERE r.business_id=OLD.business_id AND r.snapshot LIKE '%/media/'||OLD.id||'%');
END;
