CREATE TABLE booking_capacity_groups (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, branch_id TEXT NOT NULL,
 label TEXT NOT NULL, capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 20), created_at INTEGER NOT NULL,
 UNIQUE(business_id,id), FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id)
);
CREATE TABLE booking_capacity_members (
 business_id TEXT NOT NULL, group_id TEXT NOT NULL, resource_id TEXT NOT NULL,
 PRIMARY KEY(business_id,resource_id), FOREIGN KEY(business_id,group_id) REFERENCES booking_capacity_groups(business_id,id),
 FOREIGN KEY(business_id,resource_id) REFERENCES booking_resources(business_id,id)
);
CREATE INDEX booking_capacity_group_members ON booking_capacity_members(business_id,group_id);
CREATE TRIGGER booking_capacity_groups_no_update BEFORE UPDATE ON booking_capacity_groups BEGIN
 SELECT RAISE(ABORT,'immutable capacity group');
END;
CREATE TRIGGER booking_capacity_groups_no_delete BEFORE DELETE ON booking_capacity_groups BEGIN
 SELECT RAISE(ABORT,'immutable capacity group');
END;
CREATE TRIGGER booking_capacity_members_no_update BEFORE UPDATE ON booking_capacity_members BEGIN
 SELECT RAISE(ABORT,'immutable capacity member');
END;
CREATE TRIGGER booking_capacity_members_no_delete BEFORE DELETE ON booking_capacity_members BEGIN
 SELECT RAISE(ABORT,'immutable capacity member');
END;
