CREATE TABLE institutional_mfa_factors (
 account_id TEXT COLLATE "C" PRIMARY KEY REFERENCES institutional_accounts(id),
 state TEXT COLLATE "C" NOT NULL CHECK(state IN ('authorized','pending','confirmed')),
 encrypted_seed BYTEA, setup_hash TEXT COLLATE "C" UNIQUE, setup_expires_at BIGINT,
 confirmed_at BIGINT, last_counter BIGINT NOT NULL CHECK(last_counter>=-1),
 CHECK((state='authorized' AND encrypted_seed IS NULL AND setup_hash IS NOT NULL AND setup_expires_at IS NOT NULL AND confirmed_at IS NULL AND last_counter=-1)
 OR (state='pending' AND encrypted_seed IS NOT NULL AND setup_hash IS NOT NULL AND setup_expires_at IS NOT NULL AND confirmed_at IS NULL AND last_counter=-1)
 OR (state='confirmed' AND encrypted_seed IS NOT NULL AND setup_hash IS NULL AND setup_expires_at IS NULL AND confirmed_at IS NOT NULL AND last_counter>=0))
);

CREATE TABLE institutional_sessions (
 token_hash TEXT COLLATE "C" PRIMARY KEY, account_id TEXT COLLATE "C" NOT NULL REFERENCES institutional_accounts(id),
 account_revision BIGINT NOT NULL CHECK(account_revision>0), issued_at BIGINT NOT NULL,
 expires_at BIGINT NOT NULL CHECK(expires_at>issued_at)
);

CREATE INDEX institutional_sessions_account ON institutional_sessions(account_id,expires_at);

CREATE TABLE institutional_auth_events (
 id TEXT COLLATE "C" PRIMARY KEY, account_id TEXT COLLATE "C" NOT NULL REFERENCES institutional_accounts(id),
 action TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL
);

CREATE INDEX institutional_auth_events_account ON institutional_auth_events(account_id,created_at);

CREATE FUNCTION trg_institutional_auth_events_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable institutional authentication event' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER institutional_auth_events_no_update BEFORE UPDATE ON institutional_auth_events FOR EACH ROW EXECUTE FUNCTION trg_institutional_auth_events_no_update();

CREATE FUNCTION trg_institutional_auth_events_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable institutional authentication event' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER institutional_auth_events_no_delete BEFORE DELETE ON institutional_auth_events FOR EACH ROW EXECUTE FUNCTION trg_institutional_auth_events_no_delete();
