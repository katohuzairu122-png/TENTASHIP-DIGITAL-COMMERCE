CREATE TABLE pcom_accounts (
 user_id TEXT COLLATE "C" PRIMARY KEY REFERENCES users(id),
 display_name TEXT COLLATE "C" NOT NULL,
 declared_phone TEXT COLLATE "C" NOT NULL,
 created_at BIGINT NOT NULL
);

CREATE TABLE pcom_locations (
 business_id TEXT COLLATE "C" NOT NULL REFERENCES pcom_profiles(business_id),
 branch_id TEXT COLLATE "C" NOT NULL,
 kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('private_inventory','warehouse','collection_point','physical_shop','mobile_service_area','virtual')),
 private_label TEXT COLLATE "C" NOT NULL,
 is_default BIGINT NOT NULL CHECK(is_default IN (0,1)),
 created_at BIGINT NOT NULL,
 PRIMARY KEY(business_id,branch_id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id)
);

CREATE UNIQUE INDEX pcom_one_default_location ON pcom_locations(business_id) WHERE is_default=1;

CREATE TABLE pcom_profile_creations (
 user_id TEXT COLLATE "C" NOT NULL REFERENCES pcom_accounts(user_id),
 request_key TEXT COLLATE "C" NOT NULL,
 fingerprint TEXT COLLATE "C" NOT NULL,
 business_id TEXT COLLATE "C" NOT NULL UNIQUE REFERENCES pcom_profiles(business_id),
 created_at BIGINT NOT NULL,
 PRIMARY KEY(user_id,request_key)
);
