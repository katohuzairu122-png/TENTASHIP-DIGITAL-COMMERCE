CREATE TABLE branch_preparation_grants (
 business_id TEXT COLLATE "C" NOT NULL, user_id TEXT COLLATE "C" NOT NULL, branch_id TEXT COLLATE "C" NOT NULL,
 granted_by TEXT COLLATE "C" NOT NULL REFERENCES users(id), granted_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,user_id), FOREIGN KEY(business_id,user_id) REFERENCES memberships(business_id,user_id) ON DELETE CASCADE,
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id)
);

CREATE FUNCTION trg_branch_preparation_grants_membership_reset() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
DELETE FROM branch_preparation_grants WHERE business_id=OLD.business_id AND user_id=OLD.user_id;
RETURN NEW;
END;
$$;
CREATE TRIGGER branch_preparation_grants_membership_reset AFTER UPDATE ON memberships FOR EACH ROW EXECUTE FUNCTION trg_branch_preparation_grants_membership_reset();

CREATE TABLE booking_capacity_revisions (
 business_id TEXT COLLATE "C" NOT NULL, group_id TEXT COLLATE "C" NOT NULL, revision BIGINT NOT NULL CHECK(revision>0),
 capacity BIGINT NOT NULL CHECK(capacity BETWEEN 1 AND 20), weights TEXT COLLATE "C" NOT NULL CHECK(json_valid(weights)),
 actor_id TEXT COLLATE "C" NOT NULL REFERENCES users(id), effective_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,group_id,revision), FOREIGN KEY(business_id,group_id) REFERENCES booking_capacity_groups(business_id,id)
);

CREATE FUNCTION trg_booking_capacity_revisions_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable capacity revision' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER booking_capacity_revisions_no_update BEFORE UPDATE ON booking_capacity_revisions FOR EACH ROW EXECUTE FUNCTION trg_booking_capacity_revisions_no_update();

CREATE FUNCTION trg_booking_capacity_revisions_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable capacity revision' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER booking_capacity_revisions_no_delete BEFORE DELETE ON booking_capacity_revisions FOR EACH ROW EXECUTE FUNCTION trg_booking_capacity_revisions_no_delete();
