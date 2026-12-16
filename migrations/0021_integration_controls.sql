CREATE TABLE integration_rehearsals (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), draft_id TEXT NOT NULL,
 event_seq INTEGER NOT NULL REFERENCES commerce_order_events(seq), payload TEXT NOT NULL CHECK(json_valid(payload)),
 payload_sha256 TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','retry_wait','simulated_success','dead_letter')),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3), next_at INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
 UNIQUE(business_id,draft_id,event_seq)
);
CREATE INDEX integration_rehearsals_business ON integration_rehearsals(business_id,id);
CREATE TABLE integration_attempts (
 job_id TEXT NOT NULL REFERENCES integration_rehearsals(id), attempt INTEGER NOT NULL, outcome TEXT NOT NULL CHECK(outcome IN ('simulated_success','simulated_failure')), created_at INTEGER NOT NULL,
 PRIMARY KEY(job_id,attempt)
);
CREATE TRIGGER integration_attempts_no_update BEFORE UPDATE ON integration_attempts BEGIN SELECT RAISE(ABORT,'immutable rehearsal history'); END;
CREATE TRIGGER integration_attempts_no_delete BEFORE DELETE ON integration_attempts BEGIN SELECT RAISE(ABORT,'immutable rehearsal history'); END;
CREATE TABLE pos_checkpoints (
 key_id TEXT PRIMARY KEY REFERENCES integration_keys(id), event_seq INTEGER NOT NULL REFERENCES commerce_order_events(seq), updated_at INTEGER NOT NULL
);
CREATE TABLE domain_challenges (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id), draft_id TEXT NOT NULL, hostname TEXT NOT NULL,
 expected_value TEXT NOT NULL, expires_at INTEGER NOT NULL, matched_at INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX domain_challenges_business ON domain_challenges(business_id,id);
CREATE TRIGGER integration_rehearsals_payload_immutable BEFORE UPDATE OF business_id,draft_id,event_seq,payload,payload_sha256 ON integration_rehearsals BEGIN SELECT RAISE(ABORT,'immutable rehearsal payload'); END;
