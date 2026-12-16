-- PostgreSQL 16+ isolated rehearsal; no production activation.
CREATE FUNCTION json_valid(value text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT AS $$
BEGIN
    PERFORM value::json;
    RETURN true;
EXCEPTION WHEN invalid_text_representation THEN RETURN false;
END;
$$;
CREATE FUNCTION tcdc_nocase(value text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT translate(value, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz');
$$;

CREATE TABLE system_metadata (key TEXT COLLATE "C" PRIMARY KEY, value TEXT COLLATE "C" NOT NULL);

INSERT INTO system_metadata VALUES ('product','TCDC');

CREATE TABLE jobs (
 id TEXT COLLATE "C" PRIMARY KEY, kind TEXT COLLATE "C" NOT NULL, payload TEXT COLLATE "C" NOT NULL,
 state TEXT COLLATE "C" NOT NULL CHECK(state IN ('queued','running','done','dead')),
 attempts BIGINT NOT NULL DEFAULT 0 CHECK(attempts >= 0),
 available_at BIGINT NOT NULL, lease_until BIGINT, lease_token TEXT COLLATE "C",
 last_error TEXT COLLATE "C", created_at BIGINT NOT NULL,
 CHECK((state='running' AND lease_token IS NOT NULL AND lease_until IS NOT NULL) OR (state!='running' AND lease_token IS NULL AND lease_until IS NULL))
);

CREATE INDEX jobs_ready ON jobs(state, available_at, lease_until);
