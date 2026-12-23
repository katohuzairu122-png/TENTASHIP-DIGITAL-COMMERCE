-- TCDC-UAT-01/02: publication governance and product lifecycle (additive; no existing table is altered).
-- Administrative review applies only to the first business publication, the first complete menu publication and a change of
-- approved business category. Routine product and menu work stays merchant-controlled. Local synthetic review only.
CREATE TABLE publication_approvals (
 business_id TEXT PRIMARY KEY REFERENCES pcom_profiles(business_id),
 business_approved INTEGER NOT NULL CHECK(business_approved IN (0,1)),
 menu_gate INTEGER NOT NULL CHECK(menu_gate IN (0,1)),
 menu_approved INTEGER NOT NULL CHECK(menu_approved IN (0,1)),
 approved_activity TEXT NOT NULL CHECK(approved_activity IN ('products','services','mixed','quotations')),
 updated_at INTEGER NOT NULL CHECK(typeof(updated_at)='integer' AND updated_at>0),
 CHECK(menu_approved<=menu_gate)
);
CREATE TABLE publication_reviews (
 id TEXT PRIMARY KEY,
 business_id TEXT NOT NULL REFERENCES pcom_profiles(business_id),
 kind TEXT NOT NULL CHECK(kind IN ('first_business','first_menu','category_change')),
 status TEXT NOT NULL CHECK(status IN ('pending','approved','corrections','rejected')),
 catalogue_id TEXT,
 requested_activity TEXT CHECK(requested_activity IS NULL OR requested_activity IN ('products','services','mixed','quotations')),
 profile_revision INTEGER NOT NULL CHECK(profile_revision>0),
 catalogue_revision INTEGER,
 snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
 snapshot_sha256 TEXT NOT NULL CHECK(length(snapshot_sha256)=64),
 revision INTEGER NOT NULL CHECK(revision>0),
 request_hash TEXT NOT NULL UNIQUE,
 submitted_by TEXT NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer' AND created_at>0),
 decided_at INTEGER,
 decided_by TEXT,
 decision_reason TEXT,
 UNIQUE(business_id,id),
 CHECK((kind='first_menu')=(catalogue_id IS NOT NULL)),
 CHECK((kind='category_change')=(requested_activity IS NOT NULL)),
 CHECK((status='pending')=(decided_at IS NULL)),
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);
CREATE UNIQUE INDEX publication_reviews_one_pending ON publication_reviews(business_id,kind) WHERE status='pending';
CREATE INDEX publication_reviews_queue ON publication_reviews(status,created_at);
CREATE TRIGGER publication_reviews_snapshot_immutable BEFORE UPDATE OF business_id,kind,catalogue_id,requested_activity,profile_revision,catalogue_revision,snapshot,snapshot_sha256,request_hash,submitted_by,created_at ON publication_reviews BEGIN SELECT RAISE(ABORT,'immutable review snapshot'); END;
CREATE TRIGGER publication_reviews_decision_final BEFORE UPDATE ON publication_reviews WHEN OLD.status<>'pending' BEGIN SELECT RAISE(ABORT,'decided review is final'); END;
CREATE TRIGGER publication_reviews_no_delete BEFORE DELETE ON publication_reviews BEGIN SELECT RAISE(ABORT,'review history is append-only'); END;
CREATE TABLE publication_review_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 review_id TEXT NOT NULL,
 business_id TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('submitted','approved','corrections','rejected')),
 actor_kind TEXT NOT NULL CHECK(actor_kind IN ('merchant','operator')),
 actor_id TEXT NOT NULL,
 reason TEXT NOT NULL,
 created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer' AND created_at>0),
 FOREIGN KEY(business_id,review_id) REFERENCES publication_reviews(business_id,id)
);
CREATE TRIGGER publication_review_events_no_update BEFORE UPDATE ON publication_review_events BEGIN SELECT RAISE(ABORT,'immutable review event'); END;
CREATE TRIGGER publication_review_events_no_delete BEFORE DELETE ON publication_review_events BEGIN SELECT RAISE(ABORT,'immutable review event'); END;
-- A product is active unless it has a row here. Withdrawn and archived products are left out of every new publication snapshot;
-- existing order, request, stock and payment records keep their own immutable snapshots and are never rewritten.
CREATE TABLE entry_lifecycle (
 business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, entry_id TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('withdrawn','archived')),
 changed_by TEXT NOT NULL,
 changed_at INTEGER NOT NULL CHECK(typeof(changed_at)='integer' AND changed_at>0),
 PRIMARY KEY(business_id,catalogue_id,entry_id),
 FOREIGN KEY(business_id,catalogue_id,entry_id) REFERENCES catalogue_entries(business_id,catalogue_id,id)
);
CREATE TABLE entry_lifecycle_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, entry_id TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('active','withdrawn','archived')),
 actor_id TEXT NOT NULL,
 cause TEXT NOT NULL CHECK(cause IN ('merchant','category_change')),
 created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer' AND created_at>0),
 FOREIGN KEY(business_id,catalogue_id,entry_id) REFERENCES catalogue_entries(business_id,catalogue_id,id)
);
CREATE TRIGGER entry_lifecycle_events_no_update BEFORE UPDATE ON entry_lifecycle_events BEGIN SELECT RAISE(ABORT,'immutable lifecycle event'); END;
CREATE TRIGGER entry_lifecycle_events_no_delete BEFORE DELETE ON entry_lifecycle_events BEGIN SELECT RAISE(ABORT,'immutable lifecycle event'); END;
