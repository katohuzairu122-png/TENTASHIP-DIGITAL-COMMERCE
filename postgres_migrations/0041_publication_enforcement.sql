CREATE TABLE publication_approval_legacy (
 business_id TEXT COLLATE "C" PRIMARY KEY REFERENCES publication_approvals(business_id),
 evidence_versions BIGINT NOT NULL CHECK(TRUE AND evidence_versions>=1),
 first_published_at BIGINT NOT NULL CHECK(TRUE AND first_published_at>0),
 reconciled_at BIGINT NOT NULL CHECK(TRUE AND reconciled_at>0)
);

CREATE FUNCTION trg_publication_approval_legacy_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable legacy reconciliation' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER publication_approval_legacy_no_update BEFORE UPDATE ON publication_approval_legacy FOR EACH ROW EXECUTE FUNCTION trg_publication_approval_legacy_no_update();

CREATE FUNCTION trg_publication_approval_legacy_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable legacy reconciliation' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER publication_approval_legacy_no_delete BEFORE DELETE ON publication_approval_legacy FOR EACH ROW EXECUTE FUNCTION trg_publication_approval_legacy_no_delete();

INSERT INTO publication_approvals(business_id,business_approved,menu_gate,menu_approved,approved_activity,updated_at)
 SELECT p.business_id,1,1,1,p.activity,(EXTRACT(EPOCH FROM clock_timestamp())::bigint) FROM pcom_profiles p
 WHERE p.publication=1 AND EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=p.business_id)
 AND NOT EXISTS(SELECT 1 FROM publication_approvals a WHERE a.business_id=p.business_id);

INSERT INTO publication_approval_legacy(business_id,evidence_versions,first_published_at,reconciled_at)
 SELECT p.business_id,(SELECT COUNT(*) FROM catalogue_versions v WHERE v.business_id=p.business_id),(SELECT MIN(v.published_at) FROM catalogue_versions v WHERE v.business_id=p.business_id),(EXTRACT(EPOCH FROM clock_timestamp())::bigint)
 FROM pcom_profiles p WHERE p.publication=1 AND EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=p.business_id)
 AND EXISTS(SELECT 1 FROM publication_approvals a WHERE a.business_id=p.business_id) AND NOT EXISTS(SELECT 1 FROM publication_review_events e WHERE e.business_id=p.business_id);

CREATE FUNCTION trg_catalogue_versions_require_publication_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=NEW.business_id) AND NOT EXISTS(SELECT 1 FROM publication_approvals a JOIN pcom_profiles p ON p.business_id=a.business_id WHERE a.business_id=NEW.business_id AND a.business_approved=1 AND a.approved_activity=p.activity AND a.menu_approved>=a.menu_gate) THEN
    RAISE EXCEPTION 'publication approval required' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER catalogue_versions_require_publication_approval BEFORE INSERT ON catalogue_versions FOR EACH ROW EXECUTE FUNCTION trg_catalogue_versions_require_publication_approval();
