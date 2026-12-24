-- TCDC-FINAL: irreversible retirement of unused non-default private operating locations.
-- Retirement is append-only, owner-driven by the application, and database-enforced.
CREATE TABLE pcom_location_retirements (
 business_id TEXT NOT NULL,
 branch_id TEXT NOT NULL,
 actor_user_id TEXT NOT NULL REFERENCES users(id),
 retired_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,branch_id),
 FOREIGN KEY(business_id,branch_id) REFERENCES pcom_locations(business_id,branch_id)
);
CREATE TRIGGER pcom_location_retirements_no_update BEFORE UPDATE ON pcom_location_retirements BEGIN
 SELECT RAISE(ABORT,'immutable location retirement');
END;
CREATE TRIGGER pcom_location_retirements_no_delete BEFORE DELETE ON pcom_location_retirements BEGIN
 SELECT RAISE(ABORT,'immutable location retirement');
END;
CREATE TRIGGER pcom_location_retire_guard BEFORE INSERT ON pcom_location_retirements
WHEN (SELECT is_default FROM pcom_locations WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)=1
  OR EXISTS(SELECT 1 FROM inventory_stock WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)
  OR EXISTS(SELECT 1 FROM qr_destinations WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)
  OR EXISTS(SELECT 1 FROM booking_resources WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)
  OR EXISTS(SELECT 1 FROM commerce_orders WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)
  OR EXISTS(SELECT 1 FROM commercial_requests WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)
  OR EXISTS(SELECT 1 FROM memberships WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)
BEGIN
 SELECT RAISE(ABORT,'location in use or default');
END;
CREATE TRIGGER pcom_retired_no_stock BEFORE INSERT ON inventory_stock
WHEN EXISTS(SELECT 1 FROM pcom_location_retirements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)
BEGIN
 SELECT RAISE(ABORT,'location retired');
END;
CREATE TRIGGER pcom_retired_no_qr BEFORE INSERT ON qr_destinations
WHEN NEW.branch_id IS NOT NULL AND EXISTS(SELECT 1 FROM pcom_location_retirements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)
BEGIN
 SELECT RAISE(ABORT,'location retired');
END;
CREATE TRIGGER pcom_retired_no_resource BEFORE INSERT ON booking_resources
WHEN EXISTS(SELECT 1 FROM pcom_location_retirements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)
BEGIN
 SELECT RAISE(ABORT,'location retired');
END;
CREATE TRIGGER pcom_retired_no_member BEFORE INSERT ON memberships
WHEN NEW.branch_id IS NOT NULL AND EXISTS(SELECT 1 FROM pcom_location_retirements WHERE business_id=NEW.business_id AND branch_id=NEW.branch_id)
BEGIN
 SELECT RAISE(ABORT,'location retired');
END;
