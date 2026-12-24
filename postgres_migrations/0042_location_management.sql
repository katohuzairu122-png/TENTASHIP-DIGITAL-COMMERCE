CREATE TABLE pcom_location_retirements (
 business_id TEXT COLLATE "C" NOT NULL,
 branch_id TEXT COLLATE "C" NOT NULL,
 actor_user_id TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 retired_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,branch_id),
 FOREIGN KEY(business_id,branch_id) REFERENCES pcom_locations(business_id,branch_id)
);

CREATE FUNCTION trg_pcom_location_retirements_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable location retirement' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_location_retirements_no_update BEFORE UPDATE ON pcom_location_retirements FOR EACH ROW EXECUTE FUNCTION trg_pcom_location_retirements_no_update();

CREATE FUNCTION trg_pcom_location_retirements_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable location retirement' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER pcom_location_retirements_no_delete BEFORE DELETE ON pcom_location_retirements FOR EACH ROW EXECUTE FUNCTION trg_pcom_location_retirements_no_delete();

CREATE FUNCTION trg_pcom_location_retire_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF (SELECT is_default FROM pcom_locations WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)=1 OR EXISTS(SELECT 1 FROM inventory_stock WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id) OR EXISTS(SELECT 1 FROM qr_destinations WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id) OR EXISTS(SELECT 1 FROM booking_resources WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id) OR EXISTS(SELECT 1 FROM commerce_orders WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id) OR EXISTS(SELECT 1 FROM commercial_requests WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id) OR EXISTS(SELECT 1 FROM memberships WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id) THEN
    RAISE EXCEPTION 'location in use or default' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_location_retire_guard BEFORE INSERT ON pcom_location_retirements FOR EACH ROW EXECUTE FUNCTION trg_pcom_location_retire_guard();

CREATE FUNCTION trg_pcom_retired_no_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF EXISTS(SELECT 1 FROM pcom_location_retirements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id) THEN
    RAISE EXCEPTION 'location retired' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_retired_no_stock BEFORE INSERT ON inventory_stock FOR EACH ROW EXECUTE FUNCTION trg_pcom_retired_no_stock();

CREATE FUNCTION trg_pcom_retired_no_qr() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF NEW.branch_id IS NOT NULL AND EXISTS(SELECT 1 FROM pcom_location_retirements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id) THEN
    RAISE EXCEPTION 'location retired' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_retired_no_qr BEFORE INSERT ON qr_destinations FOR EACH ROW EXECUTE FUNCTION trg_pcom_retired_no_qr();

CREATE FUNCTION trg_pcom_retired_no_resource() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF EXISTS(SELECT 1 FROM pcom_location_retirements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id) THEN
    RAISE EXCEPTION 'location retired' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_retired_no_resource BEFORE INSERT ON booking_resources FOR EACH ROW EXECUTE FUNCTION trg_pcom_retired_no_resource();

CREATE FUNCTION trg_pcom_retired_no_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF NEW.branch_id IS NOT NULL AND EXISTS(SELECT 1 FROM pcom_location_retirements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id) THEN
    RAISE EXCEPTION 'location retired' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER pcom_retired_no_member BEFORE INSERT ON memberships FOR EACH ROW EXECUTE FUNCTION trg_pcom_retired_no_member();
