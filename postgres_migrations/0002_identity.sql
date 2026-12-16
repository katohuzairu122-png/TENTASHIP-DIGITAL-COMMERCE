CREATE TABLE users (
 id TEXT COLLATE "C" PRIMARY KEY, email TEXT COLLATE "C" NOT NULL UNIQUE, password_hash TEXT COLLATE "C" NOT NULL,
 created_at BIGINT NOT NULL
);

CREATE TABLE sessions (
 token_hash TEXT COLLATE "C" PRIMARY KEY, user_id TEXT COLLATE "C" NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at BIGINT NOT NULL
);

CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE auth_limits (
 bucket TEXT COLLATE "C" PRIMARY KEY, window_start BIGINT NOT NULL, attempts BIGINT NOT NULL
);

CREATE TABLE businesses (
 id TEXT COLLATE "C" PRIMARY KEY, name TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL
);

CREATE TABLE branches (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id), name TEXT COLLATE "C" NOT NULL,
 timezone TEXT COLLATE "C" NOT NULL, UNIQUE(business_id,id)
);

CREATE TABLE memberships (
 business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id), user_id TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 role TEXT COLLATE "C" NOT NULL CHECK(role IN ('owner','manager','staff')), branch_id TEXT COLLATE "C",
 PRIMARY KEY(business_id,user_id), FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 CHECK((role='staff' AND branch_id IS NOT NULL) OR (role IN ('owner','manager') AND branch_id IS NULL))
);

CREATE TABLE identity_audit (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id), actor_id TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 action TEXT COLLATE "C" NOT NULL, target_id TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL
);
