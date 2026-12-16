CREATE TABLE product_details (
 business_id TEXT COLLATE "C" NOT NULL, catalogue_id TEXT COLLATE "C" NOT NULL, entry_id TEXT COLLATE "C" NOT NULL,
 details TEXT COLLATE "C" NOT NULL CHECK(json_valid(details)),
 PRIMARY KEY(business_id,catalogue_id,entry_id),
 FOREIGN KEY(business_id,catalogue_id,entry_id) REFERENCES catalogue_entries(business_id,catalogue_id,id) ON DELETE CASCADE
);
