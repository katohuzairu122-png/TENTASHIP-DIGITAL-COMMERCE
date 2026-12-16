CREATE TABLE system_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO system_metadata VALUES ('product','TCDC');
CREATE TABLE jobs (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('queued','running','done','dead')),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
 available_at INTEGER NOT NULL, lease_until INTEGER, lease_token TEXT,
 last_error TEXT, created_at INTEGER NOT NULL,
 CHECK((state='running' AND lease_token IS NOT NULL AND lease_until IS NOT NULL) OR (state!='running' AND lease_token IS NULL AND lease_until IS NULL))
);
CREATE INDEX jobs_ready ON jobs(state, available_at, lease_until);
