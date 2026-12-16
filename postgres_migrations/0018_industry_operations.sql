CREATE TABLE industry_quantity_rules (
 business_id TEXT COLLATE "C" NOT NULL, catalogue_id TEXT COLLATE "C" NOT NULL, entry_id TEXT COLLATE "C" NOT NULL,
 minimum BIGINT NOT NULL CHECK(minimum BETWEEN 1 AND 1000000), multiple BIGINT NOT NULL CHECK(multiple BETWEEN 1 AND 1000000), revision BIGINT NOT NULL CHECK(revision>0),
 PRIMARY KEY(business_id,catalogue_id,entry_id), FOREIGN KEY(business_id,catalogue_id,entry_id) REFERENCES catalogue_entries(business_id,catalogue_id,id) ON DELETE CASCADE
);

CREATE TABLE industry_booking_rules (
 business_id TEXT COLLATE "C" NOT NULL, resource_id TEXT COLLATE "C" NOT NULL, revision BIGINT NOT NULL CHECK(revision>0),
 windows TEXT COLLATE "C" NOT NULL CHECK(json_valid(windows)), min_minutes BIGINT NOT NULL CHECK(min_minutes BETWEEN 1 AND 10080), max_minutes BIGINT NOT NULL CHECK(max_minutes BETWEEN min_minutes AND 10080),
 PRIMARY KEY(business_id,resource_id), FOREIGN KEY(business_id,resource_id) REFERENCES booking_resources(business_id,id)
);

CREATE TABLE industry_barcodes (
 business_id TEXT COLLATE "C" NOT NULL, code TEXT COLLATE "C" NOT NULL, catalogue_id TEXT COLLATE "C" NOT NULL, entry_id TEXT COLLATE "C" NOT NULL, variant_key TEXT COLLATE "C" NOT NULL, variant_options TEXT COLLATE "C" NOT NULL CHECK(json_valid(variant_options)), revision BIGINT NOT NULL CHECK(revision>0),
 PRIMARY KEY(business_id,code), FOREIGN KEY(business_id,catalogue_id,entry_id) REFERENCES catalogue_entries(business_id,catalogue_id,id) ON DELETE CASCADE
);
