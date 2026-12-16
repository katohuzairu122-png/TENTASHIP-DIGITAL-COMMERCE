CREATE TABLE pcom_service_rules (
 business_id TEXT NOT NULL, resource_id TEXT NOT NULL, entry_id TEXT NOT NULL, timezone TEXT NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN ('appointment','walk_in','hybrid','mobile')),
 duration INTEGER NOT NULL CHECK(duration BETWEEN 5 AND 480), buffer_before INTEGER NOT NULL CHECK(buffer_before BETWEEN 0 AND 120), buffer_after INTEGER NOT NULL CHECK(buffer_after BETWEEN 0 AND 120),
 windows TEXT NOT NULL CHECK(json_valid(windows)), closed_dates TEXT NOT NULL CHECK(json_valid(closed_dates)), revision INTEGER NOT NULL CHECK(revision>0),
 PRIMARY KEY(business_id,resource_id), FOREIGN KEY(business_id,resource_id) REFERENCES booking_resources(business_id,id)
);
CREATE TABLE pcom_service_allocations (
 business_id TEXT NOT NULL, request_id TEXT NOT NULL, resource_id TEXT NOT NULL, occupied_from INTEGER NOT NULL, occupied_until INTEGER NOT NULL CHECK(occupied_until>occupied_from), rule_revision INTEGER NOT NULL,
 PRIMARY KEY(business_id,request_id), FOREIGN KEY(business_id,request_id) REFERENCES commercial_requests(business_id,id), FOREIGN KEY(business_id,resource_id) REFERENCES booking_resources(business_id,id)
);
CREATE INDEX pcom_service_occupied ON pcom_service_allocations(business_id,resource_id,occupied_from,occupied_until);
CREATE TRIGGER pcom_service_allocations_no_update BEFORE UPDATE ON pcom_service_allocations BEGIN SELECT RAISE(ABORT,'immutable service allocation'); END;
CREATE TRIGGER pcom_service_allocations_no_delete BEFORE DELETE ON pcom_service_allocations BEGIN SELECT RAISE(ABORT,'immutable service allocation'); END;
CREATE TABLE pcom_walkins (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, business_id TEXT NOT NULL, resource_id TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('waiting','serving','completed','cancelled')), revision INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL, starts_at INTEGER, ends_at INTEGER, occupied_from INTEGER, occupied_until INTEGER,
 FOREIGN KEY(business_id,resource_id) REFERENCES booking_resources(business_id,id)
);
CREATE INDEX pcom_walkin_queue ON pcom_walkins(business_id,resource_id,state,seq);
