-- NEW-TDC-05: TOTP multi-factor authentication for merchant accounts.
-- Seeds are stored only AES-256-GCM sealed (key held as a Worker secret, never in the database).
-- Recovery codes are stored only as SHA-256 digests and are single use. Events never carry secrets.

CREATE TABLE merchant_mfa_factors (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK(state IN ('pending','confirmed')),
    encrypted_seed BLOB NOT NULL CHECK(length(encrypted_seed) = 49),
    last_counter INTEGER NOT NULL DEFAULT -1,
    created_at INTEGER NOT NULL CHECK(created_at > 0),
    confirmed_at INTEGER CHECK(confirmed_at IS NULL OR confirmed_at > 0)
);

CREATE TABLE merchant_mfa_recovery_codes (
    code_hash TEXT PRIMARY KEY CHECK(length(code_hash) = 64),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL CHECK(created_at > 0),
    used_at INTEGER
);

CREATE INDEX merchant_mfa_recovery_user ON merchant_mfa_recovery_codes(user_id, used_at);

CREATE TABLE merchant_mfa_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE CHECK(length(id) = 32),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event TEXT NOT NULL CHECK(event IN ('mfa_enrolled','mfa_disabled','mfa_login','recovery_code_login')),
    created_at INTEGER NOT NULL CHECK(created_at > 0)
);

CREATE INDEX merchant_mfa_events_user ON merchant_mfa_events(user_id, seq);

CREATE TRIGGER merchant_mfa_events_no_update
BEFORE UPDATE ON merchant_mfa_events
BEGIN
    SELECT RAISE(ABORT,'immutable merchant mfa event');
END;

CREATE TRIGGER merchant_mfa_events_no_delete
BEFORE DELETE ON merchant_mfa_events
BEGIN
    SELECT RAISE(ABORT,'immutable merchant mfa event');
END;
