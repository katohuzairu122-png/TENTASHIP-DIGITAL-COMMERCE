-- TCDC-EMAIL-01-R01: privacy-safe account-email delivery diagnostics and an audit of unverified-address corrections.
-- email_delivery_outcomes records, per account and purpose, how a send attempt ended: accepted by the provider, blocked because the recipient is not
-- on a restricted environment's allow-list, rejected by the provider, provider unavailable, withheld by a budget or per-account cap, or not configured.
-- It holds NO address, NO token, NO provider response and NO secret; only a closed outcome code. Rows are append-only.
-- account_email_changes records only THAT an unverified account corrected its address (never the addresses themselves).
CREATE TABLE email_delivery_outcomes (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 purpose TEXT NOT NULL CHECK(purpose IN ('verify_email','reset_password','password_changed','password_reset_done','mfa_disabled','recovery_codes_regenerated')),
 outcome TEXT NOT NULL CHECK(outcome IN ('provider_accepted','synthetic_accepted','blocked_recipient','provider_rejected','provider_unavailable','withheld_limit','not_configured','send_failed','invalid_message')),
 created_at INTEGER NOT NULL CHECK(created_at > 0)
);
CREATE INDEX email_delivery_outcomes_user ON email_delivery_outcomes(user_id, purpose, id);
CREATE INDEX email_delivery_outcomes_time ON email_delivery_outcomes(created_at, outcome);
CREATE TRIGGER email_delivery_outcomes_no_update BEFORE UPDATE ON email_delivery_outcomes BEGIN SELECT RAISE(ABORT,'immutable email delivery outcome'); END;
CREATE TRIGGER email_delivery_outcomes_no_delete BEFORE DELETE ON email_delivery_outcomes BEGIN SELECT RAISE(ABORT,'immutable email delivery outcome'); END;
CREATE TABLE account_email_changes (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created_at INTEGER NOT NULL CHECK(created_at > 0)
);
CREATE INDEX account_email_changes_user ON account_email_changes(user_id, created_at);
CREATE TRIGGER account_email_changes_no_update BEFORE UPDATE ON account_email_changes BEGIN SELECT RAISE(ABORT,'immutable account email change'); END;
CREATE TRIGGER account_email_changes_no_delete BEFORE DELETE ON account_email_changes BEGIN SELECT RAISE(ABORT,'immutable account email change'); END;
