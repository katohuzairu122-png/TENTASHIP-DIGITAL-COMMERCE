-- TCDC-MERCHANT-UX-R03 closure (additive; no existing table is altered, no history is rewritten).
-- 1. Public business profile: short description, accent colour from a fixed palette, optional merchant-pasted map link.
--    Merchant text only; never HTML or CSS. The map link is limited to https Google Maps addresses (validated in the Worker).
-- 2. Display order of a business's catalogue cards (presentation only).
-- 3. Stored decision notices: one immutable notice per administrator review decision made after this migration (no backfill),
--    with per-user read marks. Approval never publishes anything.
-- 4. Ordering preference: the merchant's recorded wish to take order requests; it grants nothing. Ordering can only be switched on
--    through the existing gated route once the business is approved.
CREATE TABLE business_profile_details (
 business_id TEXT PRIMARY KEY REFERENCES pcom_profiles(business_id),
 revision INTEGER NOT NULL CHECK(revision>0),
 description TEXT CHECK(description IS NULL OR length(trim(description)) BETWEEN 1 AND 300),
 accent TEXT NOT NULL CHECK(accent IN ('ink','forest','ocean','plum','sunset')),
 map_link TEXT CHECK(map_link IS NULL OR (length(map_link) BETWEEN 20 AND 300 AND substr(map_link,1,8)='https://')),
 updated_at INTEGER NOT NULL CHECK(typeof(updated_at)='integer' AND updated_at>0)
);
CREATE TABLE catalogue_display_order (
 business_id TEXT NOT NULL,
 catalogue_id TEXT NOT NULL,
 position INTEGER NOT NULL CHECK(position>=0 AND position<1000),
 PRIMARY KEY(business_id,catalogue_id),
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);
CREATE TABLE decision_notices (
 id TEXT PRIMARY KEY,
 business_id TEXT NOT NULL REFERENCES pcom_profiles(business_id),
 kind TEXT NOT NULL CHECK(kind IN ('first_business','first_menu','category_change')),
 outcome TEXT NOT NULL CHECK(outcome IN ('approved','corrections','rejected')),
 created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer' AND created_at>0)
);
CREATE INDEX decision_notices_business ON decision_notices(business_id,created_at);
CREATE TRIGGER decision_notices_no_update BEFORE UPDATE ON decision_notices BEGIN SELECT RAISE(ABORT,'immutable decision notice'); END;
CREATE TRIGGER decision_notices_no_delete BEFORE DELETE ON decision_notices BEGIN SELECT RAISE(ABORT,'immutable decision notice'); END;
CREATE TABLE decision_notice_reads (
 notice_id TEXT NOT NULL REFERENCES decision_notices(id),
 user_id TEXT NOT NULL REFERENCES users(id),
 read_at INTEGER NOT NULL CHECK(typeof(read_at)='integer' AND read_at>0),
 PRIMARY KEY(notice_id,user_id)
);
CREATE TRIGGER decision_notice_reads_no_update BEFORE UPDATE ON decision_notice_reads BEGIN SELECT RAISE(ABORT,'immutable read mark'); END;
CREATE TRIGGER decision_notice_reads_no_delete BEFORE DELETE ON decision_notice_reads BEGIN SELECT RAISE(ABORT,'immutable read mark'); END;
CREATE TRIGGER publication_reviews_decision_notice AFTER UPDATE OF status ON publication_reviews
WHEN OLD.status='pending' AND NEW.status<>'pending'
BEGIN INSERT INTO decision_notices(id,business_id,kind,outcome,created_at) VALUES (NEW.id,NEW.business_id,NEW.kind,NEW.status,unixepoch()); END;
CREATE TABLE ordering_preferences (
 business_id TEXT PRIMARY KEY REFERENCES pcom_profiles(business_id),
 revision INTEGER NOT NULL CHECK(revision>0),
 wants_orders INTEGER NOT NULL CHECK(wants_orders IN (0,1)),
 updated_at INTEGER NOT NULL CHECK(typeof(updated_at)='integer' AND updated_at>0)
);
