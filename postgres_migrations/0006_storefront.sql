CREATE TABLE storefront_designs (
 business_id TEXT COLLATE "C" NOT NULL, catalogue_id TEXT COLLATE "C" NOT NULL, design TEXT COLLATE "C" NOT NULL CHECK(json_valid(design)),
 PRIMARY KEY(business_id,catalogue_id), FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);
