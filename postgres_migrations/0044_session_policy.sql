CREATE TABLE session_lifetimes (
 token_hash TEXT COLLATE "C" PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
 started_at BIGINT NOT NULL,
 absolute_expires_at BIGINT NOT NULL,
 reauthenticated_at BIGINT NOT NULL,
 CHECK(absolute_expires_at>started_at AND absolute_expires_at-started_at<=28800)
);

CREATE FUNCTION trg_sessions_lifetime_on_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
INSERT INTO session_lifetimes VALUES(NEW.token_hash,(EXTRACT(EPOCH FROM clock_timestamp())::bigint),(EXTRACT(EPOCH FROM clock_timestamp())::bigint)+28800,(EXTRACT(EPOCH FROM clock_timestamp())::bigint));
RETURN NEW;
END;
$$;
CREATE TRIGGER sessions_lifetime_on_insert AFTER INSERT ON sessions FOR EACH ROW EXECUTE FUNCTION trg_sessions_lifetime_on_insert();

CREATE FUNCTION trg_sessions_lifetime_on_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
DELETE FROM session_lifetimes WHERE token_hash=OLD.token_hash;
RETURN OLD;
END;
$$;
CREATE TRIGGER sessions_lifetime_on_delete AFTER DELETE ON sessions FOR EACH ROW EXECUTE FUNCTION trg_sessions_lifetime_on_delete();
