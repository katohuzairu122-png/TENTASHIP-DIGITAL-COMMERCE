CREATE TABLE order_allocation_receipts (
 business_id TEXT NOT NULL, order_id TEXT PRIMARY KEY, allocations TEXT NOT NULL CHECK(json_valid(allocations)), created_at INTEGER NOT NULL,
 FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);
CREATE TABLE order_amendments (
 business_id TEXT NOT NULL, order_id TEXT NOT NULL, revision INTEGER NOT NULL, previous_snapshot TEXT NOT NULL CHECK(json_valid(previous_snapshot)), new_snapshot TEXT NOT NULL CHECK(json_valid(new_snapshot)), created_at INTEGER NOT NULL,
 PRIMARY KEY(order_id,revision), FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);
CREATE TABLE reservation_conversions (
 business_id TEXT NOT NULL, request_id TEXT PRIMARY KEY, request_revision INTEGER NOT NULL, estimate TEXT NOT NULL CHECK(json_valid(estimate)), order_id TEXT UNIQUE, created_at INTEGER NOT NULL,
 FOREIGN KEY(business_id,request_id) REFERENCES commercial_requests(business_id,id), FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);
CREATE TRIGGER allocation_no_update BEFORE UPDATE ON order_allocation_receipts BEGIN SELECT RAISE(ABORT,'immutable allocation'); END;
CREATE TRIGGER allocation_no_delete BEFORE DELETE ON order_allocation_receipts BEGIN SELECT RAISE(ABORT,'immutable allocation'); END;
CREATE TRIGGER amendment_no_update BEFORE UPDATE ON order_amendments BEGIN SELECT RAISE(ABORT,'immutable amendment'); END;
CREATE TRIGGER amendment_no_delete BEFORE DELETE ON order_amendments BEGIN SELECT RAISE(ABORT,'immutable amendment'); END;
CREATE TRIGGER conversion_no_delete BEFORE DELETE ON reservation_conversions BEGIN SELECT RAISE(ABORT,'immutable conversion'); END;
CREATE TRIGGER conversion_update_guard BEFORE UPDATE ON reservation_conversions WHEN OLD.order_id IS NOT NULL OR NEW.order_id IS NULL OR NEW.business_id<>OLD.business_id OR NEW.request_id<>OLD.request_id OR NEW.request_revision<>OLD.request_revision OR NEW.estimate<>OLD.estimate OR NEW.created_at<>OLD.created_at BEGIN SELECT RAISE(ABORT,'immutable conversion'); END;
