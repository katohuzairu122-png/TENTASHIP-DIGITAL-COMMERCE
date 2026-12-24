-- TCDC-FINAL-R01A: explicit, configurable free-onboarding entitlement policy (local, provisional).
-- Free access is a recorded grant, not a licence, price, plan or subscription. No payment data exists in this model.
CREATE TABLE free_onboarding_policy (
 id INTEGER PRIMARY KEY CHECK(id=1),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 listing_limit INTEGER NOT NULL CHECK(listing_limit BETWEEN 1 AND 200),
 orders INTEGER NOT NULL CHECK(orders IN (0,1)),
 requests INTEGER NOT NULL CHECK(requests IN (0,1)),
 revision INTEGER NOT NULL CHECK(revision>0),
 updated_at INTEGER NOT NULL
);
INSERT INTO free_onboarding_policy VALUES (1,1,50,1,1,1,unixepoch());
CREATE TABLE free_onboarding_policy_events (
 revision INTEGER PRIMARY KEY, actor_id TEXT NOT NULL, reason TEXT NOT NULL, snapshot TEXT NOT NULL, created_at INTEGER NOT NULL
);
INSERT INTO free_onboarding_policy_events VALUES (1,'system:migration-0043','Initial free-onboarding policy (provisional, no price)','{"enabled":1,"listing_limit":50,"orders":1,"requests":1}',unixepoch());
CREATE TRIGGER free_onboarding_policy_events_no_update BEFORE UPDATE ON free_onboarding_policy_events BEGIN SELECT RAISE(ABORT,'immutable free-onboarding history'); END;
CREATE TRIGGER free_onboarding_policy_events_no_delete BEFORE DELETE ON free_onboarding_policy_events BEGIN SELECT RAISE(ABORT,'immutable free-onboarding history'); END;
CREATE TRIGGER free_onboarding_policy_no_delete BEFORE DELETE ON free_onboarding_policy BEGIN SELECT RAISE(ABORT,'free-onboarding policy is permanent'); END;
CREATE TABLE free_onboarding_grants (
 business_id TEXT PRIMARY KEY REFERENCES pcom_profiles(business_id),
 policy_revision INTEGER NOT NULL, listing_limit INTEGER NOT NULL, orders INTEGER NOT NULL, requests INTEGER NOT NULL, granted_at INTEGER NOT NULL
);
CREATE TRIGGER free_onboarding_grants_no_update BEFORE UPDATE ON free_onboarding_grants BEGIN SELECT RAISE(ABORT,'immutable free-onboarding grant'); END;
CREATE TRIGGER free_onboarding_grants_no_delete BEFORE DELETE ON free_onboarding_grants BEGIN SELECT RAISE(ABORT,'immutable free-onboarding grant'); END;
-- Every new enrolled profile receives the grant in the same statement that creates it (any creation path), only while the policy is enabled.
CREATE TRIGGER pcom_profiles_free_grant AFTER INSERT ON pcom_profiles BEGIN
 INSERT INTO free_onboarding_grants SELECT NEW.business_id,p.revision,p.listing_limit,p.orders,p.requests,unixepoch() FROM free_onboarding_policy p WHERE p.id=1 AND p.enabled=1;
END;
-- Existing enrolled profiles are granted once so current behaviour is explicit instead of an unassigned-tenant default.
INSERT INTO free_onboarding_grants SELECT pr.business_id,p.revision,p.listing_limit,p.orders,p.requests,unixepoch() FROM pcom_profiles pr JOIN free_onboarding_policy p ON p.id=1 AND p.enabled=1;
