CREATE TABLE branch_preparation_grants (
 business_id TEXT NOT NULL, user_id TEXT NOT NULL, branch_id TEXT NOT NULL,
 granted_by TEXT NOT NULL REFERENCES users(id), granted_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,user_id), FOREIGN KEY(business_id,user_id) REFERENCES memberships(business_id,user_id) ON DELETE CASCADE,
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id)
);
CREATE TRIGGER branch_preparation_grants_membership_reset AFTER UPDATE ON memberships BEGIN
 DELETE FROM branch_preparation_grants WHERE business_id=OLD.business_id AND user_id=OLD.user_id;
END;
CREATE TABLE booking_capacity_revisions (
 business_id TEXT NOT NULL, group_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 20), weights TEXT NOT NULL CHECK(json_valid(weights)),
 actor_id TEXT NOT NULL REFERENCES users(id), effective_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,group_id,revision), FOREIGN KEY(business_id,group_id) REFERENCES booking_capacity_groups(business_id,id)
);
CREATE TRIGGER booking_capacity_revisions_no_update BEFORE UPDATE ON booking_capacity_revisions BEGIN
 SELECT RAISE(ABORT,'immutable capacity revision');
END;
CREATE TRIGGER booking_capacity_revisions_no_delete BEFORE DELETE ON booking_capacity_revisions BEGIN
 SELECT RAISE(ABORT,'immutable capacity revision');
END;
