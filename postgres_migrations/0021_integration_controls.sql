CREATE TABLE integration_rehearsals (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id), draft_id TEXT COLLATE "C" NOT NULL,
 event_seq BIGINT NOT NULL REFERENCES commerce_order_events(seq), payload TEXT COLLATE "C" NOT NULL CHECK(json_valid(payload)),
 payload_sha256 TEXT COLLATE "C" NOT NULL, state TEXT COLLATE "C" NOT NULL CHECK(state IN ('pending','retry_wait','simulated_success','dead_letter')),
 attempts BIGINT NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3), next_at BIGINT NOT NULL, revision BIGINT NOT NULL DEFAULT 1,
 UNIQUE(business_id,draft_id,event_seq)
);

CREATE INDEX integration_rehearsals_business ON integration_rehearsals(business_id,id);

CREATE TABLE integration_attempts (
 job_id TEXT COLLATE "C" NOT NULL REFERENCES integration_rehearsals(id), attempt BIGINT NOT NULL, outcome TEXT COLLATE "C" NOT NULL CHECK(outcome IN ('simulated_success','simulated_failure')), created_at BIGINT NOT NULL,
 PRIMARY KEY(job_id,attempt)
);

CREATE FUNCTION trg_integration_attempts_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable rehearsal history' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER integration_attempts_no_update BEFORE UPDATE ON integration_attempts FOR EACH ROW EXECUTE FUNCTION trg_integration_attempts_no_update();

CREATE FUNCTION trg_integration_attempts_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable rehearsal history' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER integration_attempts_no_delete BEFORE DELETE ON integration_attempts FOR EACH ROW EXECUTE FUNCTION trg_integration_attempts_no_delete();

CREATE TABLE pos_checkpoints (
 key_id TEXT COLLATE "C" PRIMARY KEY REFERENCES integration_keys(id), event_seq BIGINT NOT NULL REFERENCES commerce_order_events(seq), updated_at BIGINT NOT NULL
);

CREATE TABLE domain_challenges (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id), draft_id TEXT COLLATE "C" NOT NULL, hostname TEXT COLLATE "C" NOT NULL,
 expected_value TEXT COLLATE "C" NOT NULL, expires_at BIGINT NOT NULL, matched_at BIGINT, created_at BIGINT NOT NULL
);

CREATE INDEX domain_challenges_business ON domain_challenges(business_id,id);

CREATE FUNCTION trg_integration_rehearsals_payload_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable rehearsal payload' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER integration_rehearsals_payload_immutable BEFORE UPDATE OF business_id,draft_id,event_seq,payload,payload_sha256 ON integration_rehearsals FOR EACH ROW EXECUTE FUNCTION trg_integration_rehearsals_payload_immutable();
