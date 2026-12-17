CREATE TABLE delivery_zone_revisions (
 business_id TEXT NOT NULL REFERENCES pcom_storefronts(business_id), revision INTEGER NOT NULL CHECK(revision>0),
 zones TEXT NOT NULL CHECK(json_valid(zones)), actor_id TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,revision)
);
CREATE TABLE checkout_zone_agreements (
 business_id TEXT NOT NULL, order_id TEXT NOT NULL, zone_code TEXT NOT NULL, zone_revision INTEGER NOT NULL,
 PRIMARY KEY(business_id,order_id), FOREIGN KEY(business_id,order_id) REFERENCES pcom_checkout_orders(business_id,order_id),
 FOREIGN KEY(business_id,zone_revision) REFERENCES delivery_zone_revisions(business_id,revision)
);
CREATE TABLE order_return_resolutions (
 business_id TEXT NOT NULL, order_id TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES users(id),
 evidence TEXT NOT NULL CHECK(json_valid(evidence)), fingerprint TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,order_id), FOREIGN KEY(business_id,order_id) REFERENCES commerce_orders(business_id,id)
);
CREATE TABLE mobile_service_destinations (
 business_id TEXT NOT NULL, request_id TEXT NOT NULL, destination TEXT NOT NULL, phone TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,request_id), FOREIGN KEY(business_id,request_id) REFERENCES commercial_requests(business_id,id)
);
CREATE TRIGGER delivery_zone_revisions_no_update BEFORE UPDATE ON delivery_zone_revisions BEGIN
 SELECT RAISE(ABORT,'immutable delivery_zone_revisions');
END;
CREATE TRIGGER delivery_zone_revisions_no_delete BEFORE DELETE ON delivery_zone_revisions BEGIN
 SELECT RAISE(ABORT,'immutable delivery_zone_revisions');
END;
CREATE TRIGGER checkout_zone_agreements_no_update BEFORE UPDATE ON checkout_zone_agreements BEGIN
 SELECT RAISE(ABORT,'immutable checkout_zone_agreements');
END;
CREATE TRIGGER checkout_zone_agreements_no_delete BEFORE DELETE ON checkout_zone_agreements BEGIN
 SELECT RAISE(ABORT,'immutable checkout_zone_agreements');
END;
CREATE TRIGGER order_return_resolutions_no_update BEFORE UPDATE ON order_return_resolutions BEGIN
 SELECT RAISE(ABORT,'immutable order_return_resolutions');
END;
CREATE TRIGGER order_return_resolutions_no_delete BEFORE DELETE ON order_return_resolutions BEGIN
 SELECT RAISE(ABORT,'immutable order_return_resolutions');
END;
CREATE TRIGGER mobile_service_destinations_no_update BEFORE UPDATE ON mobile_service_destinations BEGIN
 SELECT RAISE(ABORT,'immutable mobile_service_destinations');
END;
CREATE TRIGGER mobile_service_destinations_no_delete BEFORE DELETE ON mobile_service_destinations BEGIN
 SELECT RAISE(ABORT,'immutable mobile_service_destinations');
END;
