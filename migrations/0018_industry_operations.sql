CREATE TABLE industry_quantity_rules (
 business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, entry_id TEXT NOT NULL,
 minimum INTEGER NOT NULL CHECK(minimum BETWEEN 1 AND 1000000), multiple INTEGER NOT NULL CHECK(multiple BETWEEN 1 AND 1000000), revision INTEGER NOT NULL CHECK(revision>0),
 PRIMARY KEY(business_id,catalogue_id,entry_id), FOREIGN KEY(business_id,catalogue_id,entry_id) REFERENCES catalogue_entries(business_id,catalogue_id,id) ON DELETE CASCADE
);
CREATE TABLE industry_booking_rules (
 business_id TEXT NOT NULL, resource_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 windows TEXT NOT NULL CHECK(json_valid(windows)), min_minutes INTEGER NOT NULL CHECK(min_minutes BETWEEN 1 AND 10080), max_minutes INTEGER NOT NULL CHECK(max_minutes BETWEEN min_minutes AND 10080),
 PRIMARY KEY(business_id,resource_id), FOREIGN KEY(business_id,resource_id) REFERENCES booking_resources(business_id,id)
);
CREATE TABLE industry_barcodes (
 business_id TEXT NOT NULL, code TEXT NOT NULL, catalogue_id TEXT NOT NULL, entry_id TEXT NOT NULL, variant_key TEXT NOT NULL, variant_options TEXT NOT NULL CHECK(json_valid(variant_options)), revision INTEGER NOT NULL CHECK(revision>0),
 PRIMARY KEY(business_id,code), FOREIGN KEY(business_id,catalogue_id,entry_id) REFERENCES catalogue_entries(business_id,catalogue_id,id) ON DELETE CASCADE
);
