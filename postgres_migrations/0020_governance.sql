CREATE TABLE platform_delegations (
 credential_id TEXT COLLATE "C" PRIMARY KEY REFERENCES platform_credentials(id),
 profile TEXT COLLATE "C" NOT NULL CHECK(profile IN ('incident_responder','privacy_reviewer','audit_reviewer'))
);

CREATE FUNCTION trg_delegation_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable delegation' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER delegation_no_update BEFORE UPDATE ON platform_delegations FOR EACH ROW EXECUTE FUNCTION trg_delegation_no_update();

CREATE FUNCTION trg_delegation_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable delegation' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER delegation_no_delete BEFORE DELETE ON platform_delegations FOR EACH ROW EXECUTE FUNCTION trg_delegation_no_delete();

CREATE TABLE privacy_cases (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id),
 requested_by TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('access','correction','erasure','retention_review')),
 state TEXT COLLATE "C" NOT NULL CHECK(state IN ('submitted','in_review','withdrawn','closed_without_action')),
 revision BIGINT NOT NULL CHECK(revision>0), created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL
);

CREATE INDEX privacy_cases_business ON privacy_cases(business_id,created_at);

CREATE TABLE policy_reviews (
 id TEXT COLLATE "C" PRIMARY KEY, draft_id TEXT COLLATE "C" NOT NULL REFERENCES policy_drafts(id),
 actor TEXT COLLATE "C" NOT NULL, disposition TEXT COLLATE "C" NOT NULL CHECK(disposition IN ('needs_changes','reviewed_not_approved')),
 created_at BIGINT NOT NULL, UNIQUE(draft_id,actor)
);

CREATE FUNCTION trg_policy_review_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable review' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER policy_review_no_update BEFORE UPDATE ON policy_reviews FOR EACH ROW EXECUTE FUNCTION trg_policy_review_no_update();

CREATE FUNCTION trg_policy_review_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable review' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER policy_review_no_delete BEFORE DELETE ON policy_reviews FOR EACH ROW EXECUTE FUNCTION trg_policy_review_no_delete();

CREATE TABLE incident_updates (
 id TEXT COLLATE "C" PRIMARY KEY, incident_id TEXT COLLATE "C" NOT NULL REFERENCES platform_incidents(id), actor TEXT COLLATE "C" NOT NULL,
 kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('acknowledged','mitigation_recorded')), revision BIGINT NOT NULL,
 created_at BIGINT NOT NULL, UNIQUE(incident_id,revision)
);

CREATE FUNCTION trg_incident_update_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable incident update' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER incident_update_no_update BEFORE UPDATE ON incident_updates FOR EACH ROW EXECUTE FUNCTION trg_incident_update_no_update();

CREATE FUNCTION trg_incident_update_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable incident update' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER incident_update_no_delete BEFORE DELETE ON incident_updates FOR EACH ROW EXECUTE FUNCTION trg_incident_update_no_delete();
