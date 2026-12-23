-- NEW-TDC-04: email verification and password recovery for merchant accounts.
-- Challenge secrets are never stored; only their SHA-256 digest. Events never carry credentials.

CREATE TABLE account_verifications (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    verified_at INTEGER NOT NULL CHECK(verified_at > 0),
    method TEXT NOT NULL CHECK(method IN ('email_link','password_reset'))
);

CREATE TABLE account_challenges (
    token_hash TEXT PRIMARY KEY CHECK(length(token_hash) = 64),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK(purpose IN ('verify_email','reset_password')),
    created_at INTEGER NOT NULL CHECK(created_at > 0),
    expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
    consumed_at INTEGER
);

CREATE INDEX account_challenges_user ON account_challenges(user_id, purpose, consumed_at);

CREATE TABLE account_security_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event TEXT NOT NULL CHECK(event IN ('verification_requested','email_verified','recovery_requested','password_reset')),
    delivery TEXT CHECK(delivery IS NULL OR delivery IN ('synthetic','disabled','provider')),
    created_at INTEGER NOT NULL CHECK(created_at > 0)
);

CREATE INDEX account_security_events_user ON account_security_events(user_id, seq);

CREATE TRIGGER account_security_events_no_update
BEFORE UPDATE ON account_security_events
BEGIN
    SELECT RAISE(ABORT,'immutable account security event');
END;

CREATE TRIGGER account_security_events_no_delete
BEFORE DELETE ON account_security_events
BEGIN
    SELECT RAISE(ABORT,'immutable account security event');
END;
