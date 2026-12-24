CREATE TABLE free_onboarding_policy (
 id BIGINT PRIMARY KEY CHECK(id=1),
 enabled BIGINT NOT NULL CHECK(enabled IN (0,1)),
 listing_limit BIGINT NOT NULL CHECK(listing_limit BETWEEN 1 AND 200),
 orders BIGINT NOT NULL CHECK(orders IN (0,1)),
 requests BIGINT NOT NULL CHECK(requests IN (0,1)),
 revision BIGINT NOT NULL CHECK(revision>0),
 updated_at BIGINT NOT NULL
);

INSERT INTO free_onboarding_policy VALUES (1,1,50,1,1,1,(EXTRACT(EPOCH FROM clock_timestamp())::bigint));

CREATE TABLE free_onboarding_policy_events (
 revision BIGINT PRIMARY KEY, actor_id TEXT COLLATE "C" NOT NULL, reason TEXT COLLATE "C" NOT NULL, snapshot TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL
);

INSERT INTO free_onboarding_policy_events VALUES (1,'system:migration-0043','Initial free-onboarding policy (provisional, no price)','{"enabled":1,"listing_limit":50,"orders":1,"requests":1}',(EXTRACT(EPOCH FROM clock_timestamp())::bigint));

CREATE FUNCTION trg_free_onboarding_policy_events_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable free-onboarding history' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER free_onboarding_policy_events_no_update BEFORE UPDATE ON free_onboarding_policy_events FOR EACH ROW EXECUTE FUNCTION trg_free_onboarding_policy_events_no_update();

CREATE FUNCTION trg_free_onboarding_policy_events_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable free-onboarding history' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER free_onboarding_policy_events_no_delete BEFORE DELETE ON free_onboarding_policy_events FOR EACH ROW EXECUTE FUNCTION trg_free_onboarding_policy_events_no_delete();

CREATE FUNCTION trg_free_onboarding_policy_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'free-onboarding policy is permanent' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER free_onboarding_policy_no_delete BEFORE DELETE ON free_onboarding_policy FOR EACH ROW EXECUTE FUNCTION trg_free_onboarding_policy_no_delete();

CREATE TABLE free_onboarding_grants (
 business_id TEXT COLLATE "C" PRIMARY KEY REFERENCES pcom_profiles(business_id),
 policy_revision BIGINT NOT NULL, listing_limit BIGINT NOT NULL, orders BIGINT NOT NULL, requests BIGINT NOT NULL, granted_at BIGINT NOT NULL
);

CREATE FUNCTION trg_free_onboarding_grants_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable free-onboarding grant' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER free_onboarding_grants_no_update BEFORE UPDATE ON free_onboarding_grants FOR EACH ROW EXECUTE FUNCTION trg_free_onboarding_grants_no_update();

CREATE FUNCTION trg_free_onboarding_grants_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable free-onboarding grant' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER free_onboarding_grants_no_delete BEFORE DELETE ON free_onboarding_grants FOR EACH ROW EXECUTE FUNCTION trg_free_onboarding_grants_no_delete();

CREATE FUNCTION trg_pcom_profiles_free_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
INSERT INTO free_onboarding_grants SELECT NEW.business_id,p.revision,p.listing_limit,p.orders,p.requests,(EXTRACT(EPOCH FROM clock_timestamp())::bigint) FROM free_onboarding_policy p WHERE p.id=1 AND p.enabled=1;
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_profiles_free_grant AFTER INSERT ON pcom_profiles FOR EACH ROW EXECUTE FUNCTION trg_pcom_profiles_free_grant();

INSERT INTO free_onboarding_grants SELECT pr.business_id,p.revision,p.listing_limit,p.orders,p.requests,(EXTRACT(EPOCH FROM clock_timestamp())::bigint) FROM pcom_profiles pr JOIN free_onboarding_policy p ON p.id=1 AND p.enabled=1;
