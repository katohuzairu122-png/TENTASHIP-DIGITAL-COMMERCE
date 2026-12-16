CREATE TABLE platform_delegations (
 credential_id TEXT PRIMARY KEY REFERENCES platform_credentials(id),
 profile TEXT NOT NULL CHECK(profile IN ('incident_responder','privacy_reviewer','audit_reviewer'))
);
CREATE TRIGGER delegation_no_update BEFORE UPDATE ON platform_delegations BEGIN SELECT RAISE(ABORT,'immutable delegation'); END;
CREATE TRIGGER delegation_no_delete BEFORE DELETE ON platform_delegations BEGIN SELECT RAISE(ABORT,'immutable delegation'); END;
CREATE TABLE privacy_cases (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id),
 requested_by TEXT NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL CHECK(kind IN ('access','correction','erasure','retention_review')),
 state TEXT NOT NULL CHECK(state IN ('submitted','in_review','withdrawn','closed_without_action')),
 revision INTEGER NOT NULL CHECK(revision>0), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX privacy_cases_business ON privacy_cases(business_id,created_at);
CREATE TABLE policy_reviews (
 id TEXT PRIMARY KEY, draft_id TEXT NOT NULL REFERENCES policy_drafts(id),
 actor TEXT NOT NULL, disposition TEXT NOT NULL CHECK(disposition IN ('needs_changes','reviewed_not_approved')),
 created_at INTEGER NOT NULL, UNIQUE(draft_id,actor)
);
CREATE TRIGGER policy_review_no_update BEFORE UPDATE ON policy_reviews BEGIN SELECT RAISE(ABORT,'immutable review'); END;
CREATE TRIGGER policy_review_no_delete BEFORE DELETE ON policy_reviews BEGIN SELECT RAISE(ABORT,'immutable review'); END;
CREATE TABLE incident_updates (
 id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES platform_incidents(id), actor TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('acknowledged','mitigation_recorded')), revision INTEGER NOT NULL,
 created_at INTEGER NOT NULL, UNIQUE(incident_id,revision)
);
CREATE TRIGGER incident_update_no_update BEFORE UPDATE ON incident_updates BEGIN SELECT RAISE(ABORT,'immutable incident update'); END;
CREATE TRIGGER incident_update_no_delete BEFORE DELETE ON incident_updates BEGIN SELECT RAISE(ABORT,'immutable incident update'); END;
