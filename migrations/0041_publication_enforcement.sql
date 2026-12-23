-- TCDC-UAT-01/02 release-candidate closure (additive). Publication approval is enforced in the database for every engine:
-- a business that has a commercial profile cannot receive a new catalogue version unless its first business publication, its
-- first complete menu and its current category have been approved through a review. A legacy operator capability change is not
-- an approval. Businesses that already published before this policy are reconciled from verified historical evidence only.
CREATE TABLE publication_approval_legacy (
 business_id TEXT PRIMARY KEY REFERENCES publication_approvals(business_id),
 evidence_versions INTEGER NOT NULL CHECK(typeof(evidence_versions)='integer' AND evidence_versions>=1),
 first_published_at INTEGER NOT NULL CHECK(typeof(first_published_at)='integer' AND first_published_at>0),
 reconciled_at INTEGER NOT NULL CHECK(typeof(reconciled_at)='integer' AND reconciled_at>0)
);
CREATE TRIGGER publication_approval_legacy_no_update BEFORE UPDATE ON publication_approval_legacy BEGIN SELECT RAISE(ABORT,'immutable legacy reconciliation'); END;
CREATE TRIGGER publication_approval_legacy_no_delete BEFORE DELETE ON publication_approval_legacy BEGIN SELECT RAISE(ABORT,'immutable legacy reconciliation'); END;
-- Reconcile only businesses that are currently enabled for publication AND hold at least one real published catalogue version.
-- No other business is approved automatically; unreviewed businesses and menus stay blocked until a review decides.
INSERT INTO publication_approvals(business_id,business_approved,menu_gate,menu_approved,approved_activity,updated_at)
 SELECT p.business_id,1,1,1,p.activity,unixepoch() FROM pcom_profiles p
 WHERE p.publication=1 AND EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=p.business_id)
 AND NOT EXISTS(SELECT 1 FROM publication_approvals a WHERE a.business_id=p.business_id);
INSERT INTO publication_approval_legacy(business_id,evidence_versions,first_published_at,reconciled_at)
 SELECT p.business_id,(SELECT COUNT(*) FROM catalogue_versions v WHERE v.business_id=p.business_id),(SELECT MIN(v.published_at) FROM catalogue_versions v WHERE v.business_id=p.business_id),unixepoch()
 FROM pcom_profiles p WHERE p.publication=1 AND EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=p.business_id)
 AND EXISTS(SELECT 1 FROM publication_approvals a WHERE a.business_id=p.business_id) AND NOT EXISTS(SELECT 1 FROM publication_review_events e WHERE e.business_id=p.business_id);
CREATE TRIGGER catalogue_versions_require_publication_approval BEFORE INSERT ON catalogue_versions
WHEN EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=NEW.business_id)
 AND NOT EXISTS(SELECT 1 FROM publication_approvals a JOIN pcom_profiles p ON p.business_id=a.business_id WHERE a.business_id=NEW.business_id AND a.business_approved=1 AND a.approved_activity=p.activity AND a.menu_approved>=a.menu_gate)
BEGIN SELECT RAISE(ABORT,'publication approval required'); END;
