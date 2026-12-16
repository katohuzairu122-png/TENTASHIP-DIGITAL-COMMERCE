CREATE TABLE order_allocation_receipts (
 business_id TEXT COLLATE "C" NOT NULL, order_id TEXT COLLATE "C" PRIMARY KEY, allocations TEXT COLLATE "C" NOT NULL CHECK(json_valid(allocations)), created_at BIGINT NOT NULL,
 FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);

CREATE TABLE order_amendments (
 business_id TEXT COLLATE "C" NOT NULL, order_id TEXT COLLATE "C" NOT NULL, revision BIGINT NOT NULL, previous_snapshot TEXT COLLATE "C" NOT NULL CHECK(json_valid(previous_snapshot)), new_snapshot TEXT COLLATE "C" NOT NULL CHECK(json_valid(new_snapshot)), created_at BIGINT NOT NULL,
 PRIMARY KEY(order_id,revision), FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);

CREATE TABLE reservation_conversions (
 business_id TEXT COLLATE "C" NOT NULL, request_id TEXT COLLATE "C" PRIMARY KEY, request_revision BIGINT NOT NULL, estimate TEXT COLLATE "C" NOT NULL CHECK(json_valid(estimate)), order_id TEXT COLLATE "C" UNIQUE, created_at BIGINT NOT NULL,
 FOREIGN KEY(business_id,request_id) REFERENCES commercial_requests(business_id,id), FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);

CREATE FUNCTION trg_allocation_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable allocation' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER allocation_no_update BEFORE UPDATE ON order_allocation_receipts FOR EACH ROW EXECUTE FUNCTION trg_allocation_no_update();

CREATE FUNCTION trg_allocation_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable allocation' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER allocation_no_delete BEFORE DELETE ON order_allocation_receipts FOR EACH ROW EXECUTE FUNCTION trg_allocation_no_delete();

CREATE FUNCTION trg_amendment_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable amendment' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER amendment_no_update BEFORE UPDATE ON order_amendments FOR EACH ROW EXECUTE FUNCTION trg_amendment_no_update();

CREATE FUNCTION trg_amendment_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable amendment' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER amendment_no_delete BEFORE DELETE ON order_amendments FOR EACH ROW EXECUTE FUNCTION trg_amendment_no_delete();

CREATE FUNCTION trg_conversion_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable conversion' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER conversion_no_delete BEFORE DELETE ON reservation_conversions FOR EACH ROW EXECUTE FUNCTION trg_conversion_no_delete();

CREATE FUNCTION trg_conversion_update_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF OLD.order_id IS NOT NULL OR NEW.order_id IS NULL OR NEW.business_id<>OLD.business_id OR NEW.request_id<>OLD.request_id OR NEW.request_revision<>OLD.request_revision OR NEW.estimate<>OLD.estimate OR NEW.created_at<>OLD.created_at THEN
    RAISE EXCEPTION 'immutable conversion' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER conversion_update_guard BEFORE UPDATE ON reservation_conversions FOR EACH ROW EXECUTE FUNCTION trg_conversion_update_guard();
