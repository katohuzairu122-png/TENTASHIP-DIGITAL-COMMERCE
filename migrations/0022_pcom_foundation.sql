CREATE TABLE pcom_profiles (
 business_id TEXT PRIMARY KEY REFERENCES businesses(id),
 legal_identity TEXT NOT NULL CHECK(legal_identity IN ('individual','sole_proprietor','partnership','company','organization')),
 workspace TEXT NOT NULL CHECK(workspace IN ('personal','microbusiness','business','enterprise')),
 operating_model TEXT NOT NULL CHECK(operating_model IN ('home','mobile','online','physical','multiple')),
 activity TEXT NOT NULL CHECK(activity IN ('products','services','mixed','quotations')),
 country TEXT NOT NULL CHECK(length(country)=2),
 revision INTEGER NOT NULL CHECK(revision>0),
 contact_review INTEGER NOT NULL DEFAULT 0 CHECK(contact_review IN (0,1)),
 identity_review INTEGER NOT NULL DEFAULT 0 CHECK(identity_review IN (0,1)),
 eligibility_review INTEGER NOT NULL DEFAULT 0 CHECK(eligibility_review IN (0,1)),
 publication INTEGER NOT NULL DEFAULT 0 CHECK(publication IN (0,1)),
 orders INTEGER NOT NULL DEFAULT 0 CHECK(orders IN (0,1)),
 appointments INTEGER NOT NULL DEFAULT 0 CHECK(appointments IN (0,1)),
 requests INTEGER NOT NULL DEFAULT 0 CHECK(requests IN (0,1)),
 CHECK(identity_review<=contact_review AND eligibility_review<=identity_review),
 CHECK(publication<=eligibility_review AND orders<=publication AND appointments<=publication AND requests<=publication)
);
CREATE TABLE pcom_profile_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 business_id TEXT NOT NULL REFERENCES businesses(id),
 revision INTEGER NOT NULL,
 actor_kind TEXT NOT NULL CHECK(actor_kind IN ('merchant','operator')),
 actor_id TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('classify','review')),
 reason TEXT NOT NULL,
 snapshot TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 UNIQUE(business_id,revision)
);
CREATE TRIGGER pcom_events_no_update BEFORE UPDATE ON pcom_profile_events BEGIN
 SELECT RAISE(ABORT,'immutable PCOM event');
END;
CREATE TRIGGER pcom_events_no_delete BEFORE DELETE ON pcom_profile_events BEGIN
 SELECT RAISE(ABORT,'immutable PCOM event');
END;
