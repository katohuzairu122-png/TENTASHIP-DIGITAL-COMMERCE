-- NEW-TDC-07-R01: mandatory MFA for privileged merchant accounts, rollback protection, custody events and recovery write-shape equalisation.
-- Enrolment-only sessions live in their own table, so every existing authorization path (which reads `sessions`) refuses them by construction.
-- A session for an account with a confirmed factor can only be inserted together with a one-time proof row written by the verified login batch.

CREATE TABLE merchant_mfa_policy (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    enforce_privileged INTEGER NOT NULL CHECK(enforce_privileged IN (0,1)),
    revision INTEGER NOT NULL CHECK(revision >= 1),
    updated_at INTEGER NOT NULL CHECK(updated_at >= 0)
);

INSERT INTO merchant_mfa_policy(id,enforce_privileged,revision,updated_at) VALUES (1,1,1,0);

CREATE TABLE merchant_mfa_enrol_sessions (
    token_hash TEXT PRIMARY KEY CHECK(length(token_hash) = 64),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);

CREATE INDEX merchant_mfa_enrol_user ON merchant_mfa_enrol_sessions(user_id);

CREATE TABLE merchant_mfa_login_proofs (
    token_hash TEXT PRIMARY KEY CHECK(length(token_hash) = 64),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL CHECK(created_at > 0)
);

CREATE TRIGGER sessions_require_mfa_proof
BEFORE INSERT ON sessions
BEGIN
    SELECT RAISE(ABORT,'mfa_proof_required')
    WHERE EXISTS(SELECT 1 FROM merchant_mfa_factors f WHERE f.user_id = NEW.user_id AND f.state = 'confirmed')
      AND NOT EXISTS(SELECT 1 FROM merchant_mfa_login_proofs p WHERE p.token_hash = NEW.token_hash AND p.user_id = NEW.user_id);
END;

CREATE TABLE merchant_mfa_custody_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE CHECK(length(id) = 32),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event TEXT NOT NULL CHECK(event IN ('custody_rewrap','factor_reset')),
    key_version INTEGER NOT NULL CHECK(key_version BETWEEN 0 AND 255),
    created_at INTEGER NOT NULL CHECK(created_at > 0)
);

CREATE TRIGGER merchant_mfa_custody_events_no_update
BEFORE UPDATE ON merchant_mfa_custody_events
BEGIN
    SELECT RAISE(ABORT,'immutable merchant mfa custody event');
END;

CREATE TRIGGER merchant_mfa_custody_events_no_delete
BEFORE DELETE ON merchant_mfa_custody_events
BEGIN
    SELECT RAISE(ABORT,'immutable merchant mfa custody event');
END;

-- Equal-shape work for recovery requests on unknown addresses: the same number of write statements as the known-address path, self-cleaning
-- (insert, touch, delete in one batch), so the table stays empty and carries no data about any request.
CREATE TABLE account_recovery_noise (
    token_hash TEXT PRIMARY KEY CHECK(length(token_hash) = 64),
    created_at INTEGER NOT NULL CHECK(created_at > 0)
);
