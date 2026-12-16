CREATE TABLE pcom_accounts (
 user_id TEXT PRIMARY KEY REFERENCES users(id),
 display_name TEXT NOT NULL,
 declared_phone TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TABLE pcom_locations (
 business_id TEXT NOT NULL REFERENCES pcom_profiles(business_id),
 branch_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('private_inventory','warehouse','collection_point','physical_shop','mobile_service_area','virtual')),
 private_label TEXT NOT NULL,
 is_default INTEGER NOT NULL CHECK(is_default IN (0,1)),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(business_id,branch_id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id)
);
CREATE UNIQUE INDEX pcom_one_default_location ON pcom_locations(business_id) WHERE is_default=1;
CREATE TABLE pcom_profile_creations (
 user_id TEXT NOT NULL REFERENCES pcom_accounts(user_id),
 request_key TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 business_id TEXT NOT NULL UNIQUE REFERENCES pcom_profiles(business_id),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,request_key)
);
