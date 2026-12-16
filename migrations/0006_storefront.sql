CREATE TABLE storefront_designs (
 business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, design TEXT NOT NULL CHECK(json_valid(design)),
 PRIMARY KEY(business_id,catalogue_id), FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);
