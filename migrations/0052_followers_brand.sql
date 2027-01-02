-- TCDC Business Link R02 (provisional): anonymous follower counter and a delete guard that also protects draft Business Link images.
-- Followers are pseudonymous: the browser keeps a random key, the server stores only its SHA-256 per business. No name, contact, IP or account is stored,
-- and nothing is sent to followers. A follower row can be removed by the holder of the same key. Migrations 0001-0051 are unchanged.
CREATE TABLE business_followers (
 business_id TEXT NOT NULL REFERENCES businesses(id),
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64),
 created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer' AND created_at>0),
 PRIMARY KEY(business_id,key_hash)
);
CREATE TRIGGER business_followers_limit BEFORE INSERT ON business_followers
BEGIN SELECT RAISE(ABORT,'follower limit') WHERE (SELECT COUNT(*) FROM business_followers WHERE business_id=NEW.business_id)>=100000; END;
CREATE TRIGGER business_followers_immutable BEFORE UPDATE ON business_followers BEGIN SELECT RAISE(ABORT,'immutable follower'); END;

-- Logo and cover images reuse the immutable image store (entry ids 'brand-logo' / 'brand-cover'); a draft design may reference them before any publication,
-- so the guarded delete now also refuses images mentioned by a draft storefront design of the same business.
DROP TRIGGER product_media_guarded_delete;
CREATE TRIGGER product_media_guarded_delete BEFORE DELETE ON product_media_objects BEGIN
 SELECT RAISE(ABORT,'image in use or too new') WHERE OLD.created_at>unixepoch()-3600
  OR EXISTS(SELECT 1 FROM product_details d WHERE d.business_id=OLD.business_id AND d.details LIKE '%/media/'||OLD.id||'%')
  OR EXISTS(SELECT 1 FROM storefront_designs s WHERE s.business_id=OLD.business_id AND s.design LIKE '%/media/'||OLD.id||'%')
  OR EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=OLD.business_id AND v.snapshot LIKE '%/media/'||OLD.id||'%')
  OR EXISTS(SELECT 1 FROM publication_reviews r WHERE r.business_id=OLD.business_id AND r.snapshot LIKE '%/media/'||OLD.id||'%');
END;
