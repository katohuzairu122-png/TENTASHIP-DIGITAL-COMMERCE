CREATE TABLE licence_policy (
 id BIGINT PRIMARY KEY CHECK(id=1), strict BIGINT NOT NULL CHECK(strict IN (0,1)), revision BIGINT NOT NULL CHECK(revision>=0)
);

INSERT INTO licence_policy VALUES (1,0,0);

CREATE TABLE subscription_rehearsals (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id), licence_revision BIGINT NOT NULL,
 reference TEXT COLLATE "C" NOT NULL, currency TEXT COLLATE "C" NOT NULL, expected_minor BIGINT NOT NULL CHECK(expected_minor>=0),
 observed_minor BIGINT NOT NULL CHECK(observed_minor>=0), operator TEXT COLLATE "C" NOT NULL, reason TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL,
 UNIQUE(business_id,reference), FOREIGN KEY(business_id,licence_revision) REFERENCES licence_events(business_id,revision)
);

CREATE FUNCTION trg_subscription_rehearsals_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable subscription rehearsal' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER subscription_rehearsals_no_update BEFORE UPDATE ON subscription_rehearsals FOR EACH ROW EXECUTE FUNCTION trg_subscription_rehearsals_no_update();

CREATE FUNCTION trg_subscription_rehearsals_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable subscription rehearsal' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER subscription_rehearsals_no_delete BEFORE DELETE ON subscription_rehearsals FOR EACH ROW EXECUTE FUNCTION trg_subscription_rehearsals_no_delete();

CREATE TABLE deployment_drafts (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id), licence_revision BIGINT NOT NULL,
 kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('white_label','dedicated')), label TEXT COLLATE "C" NOT NULL, created_by TEXT COLLATE "C" NOT NULL REFERENCES users(id), created_at BIGINT NOT NULL,
 UNIQUE(business_id,licence_revision,kind), FOREIGN KEY(business_id,licence_revision) REFERENCES licence_events(business_id,revision)
);
