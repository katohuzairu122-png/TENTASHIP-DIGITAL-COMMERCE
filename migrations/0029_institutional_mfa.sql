CREATE TABLE institutional_mfa_factors (
 account_id TEXT PRIMARY KEY REFERENCES institutional_accounts(id),
 state TEXT NOT NULL CHECK(state IN ('authorized','pending','confirmed')),
 encrypted_seed BLOB, setup_hash TEXT UNIQUE, setup_expires_at INTEGER,
 confirmed_at INTEGER, last_counter INTEGER NOT NULL CHECK(last_counter>=-1),
 CHECK((state='authorized' AND encrypted_seed IS NULL AND setup_hash IS NOT NULL AND setup_expires_at IS NOT NULL AND confirmed_at IS NULL AND last_counter=-1)
 OR (state='pending' AND encrypted_seed IS NOT NULL AND setup_hash IS NOT NULL AND setup_expires_at IS NOT NULL AND confirmed_at IS NULL AND last_counter=-1)
 OR (state='confirmed' AND encrypted_seed IS NOT NULL AND setup_hash IS NULL AND setup_expires_at IS NULL AND confirmed_at IS NOT NULL AND last_counter>=0))
);
CREATE TABLE institutional_sessions (
 token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES institutional_accounts(id),
 account_revision INTEGER NOT NULL CHECK(account_revision>0), issued_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>issued_at)
);
CREATE INDEX institutional_sessions_account ON institutional_sessions(account_id,expires_at);
CREATE TABLE institutional_auth_events (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES institutional_accounts(id),
 action TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX institutional_auth_events_account ON institutional_auth_events(account_id,created_at);
CREATE TRIGGER institutional_auth_events_no_update BEFORE UPDATE ON institutional_auth_events BEGIN
 SELECT RAISE(ABORT,'immutable institutional authentication event');
END;
CREATE TRIGGER institutional_auth_events_no_delete BEFORE DELETE ON institutional_auth_events BEGIN
 SELECT RAISE(ABORT,'immutable institutional authentication event');
END;
