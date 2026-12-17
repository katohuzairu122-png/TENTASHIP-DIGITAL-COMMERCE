CREATE TABLE booking_capacity_groups (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL, branch_id TEXT COLLATE "C" NOT NULL,
 label TEXT COLLATE "C" NOT NULL, capacity BIGINT NOT NULL CHECK(capacity BETWEEN 1 AND 20), created_at BIGINT NOT NULL,
 UNIQUE(business_id,id), FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id)
);

CREATE TABLE booking_capacity_members (
 business_id TEXT COLLATE "C" NOT NULL, group_id TEXT COLLATE "C" NOT NULL, resource_id TEXT COLLATE "C" NOT NULL,
 PRIMARY KEY(business_id,resource_id), FOREIGN KEY(business_id,group_id) REFERENCES booking_capacity_groups(business_id,id),
 FOREIGN KEY(business_id,resource_id) REFERENCES booking_resources(business_id,id)
);

CREATE INDEX booking_capacity_group_members ON booking_capacity_members(business_id,group_id);

CREATE FUNCTION trg_booking_capacity_groups_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable capacity group' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER booking_capacity_groups_no_update BEFORE UPDATE ON booking_capacity_groups FOR EACH ROW EXECUTE FUNCTION trg_booking_capacity_groups_no_update();

CREATE FUNCTION trg_booking_capacity_groups_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable capacity group' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER booking_capacity_groups_no_delete BEFORE DELETE ON booking_capacity_groups FOR EACH ROW EXECUTE FUNCTION trg_booking_capacity_groups_no_delete();

CREATE FUNCTION trg_booking_capacity_members_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable capacity member' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER booking_capacity_members_no_update BEFORE UPDATE ON booking_capacity_members FOR EACH ROW EXECUTE FUNCTION trg_booking_capacity_members_no_update();

CREATE FUNCTION trg_booking_capacity_members_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable capacity member' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER booking_capacity_members_no_delete BEFORE DELETE ON booking_capacity_members FOR EACH ROW EXECUTE FUNCTION trg_booking_capacity_members_no_delete();
