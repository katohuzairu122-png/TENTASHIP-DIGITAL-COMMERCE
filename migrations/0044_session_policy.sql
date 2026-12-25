-- TCDC-UAT-04 session policy: eight-hour absolute lifetime, one-hour inactivity window, recent-authentication timestamp.
-- sessions.expires_at keeps its meaning (the current inactivity deadline), so every existing check stays valid.
CREATE TABLE session_lifetimes (
 token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
 started_at INTEGER NOT NULL,
 absolute_expires_at INTEGER NOT NULL,
 reauthenticated_at INTEGER NOT NULL,
 CHECK(absolute_expires_at>started_at AND absolute_expires_at-started_at<=28800)
);
-- Every session minted by any path receives a lifetime row atomically; a sign-in counts as the first authentication.
CREATE TRIGGER sessions_lifetime_on_insert AFTER INSERT ON sessions
BEGIN
 INSERT INTO session_lifetimes VALUES(NEW.token_hash,unixepoch(),unixepoch()+28800,unixepoch());
END;
-- Rows are removed with their session whether or not the runtime enforces foreign keys (revocation, logout, expiry sweeps, restore).
CREATE TRIGGER sessions_lifetime_on_delete AFTER DELETE ON sessions
BEGIN
 DELETE FROM session_lifetimes WHERE token_hash=OLD.token_hash;
END;
