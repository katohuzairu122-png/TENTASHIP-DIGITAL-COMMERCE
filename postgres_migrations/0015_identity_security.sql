CREATE TABLE identity_verifications (
 user_id TEXT COLLATE "C" PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 verified_at BIGINT NOT NULL,
 source TEXT COLLATE "C" NOT NULL CHECK(source='local_operator_challenge')
);

CREATE TABLE identity_challenges (
 token_hash TEXT COLLATE "C" PRIMARY KEY,
 user_id TEXT COLLATE "C" NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 purpose TEXT COLLATE "C" NOT NULL CHECK(purpose IN ('verify','recover')),
 expires_at BIGINT NOT NULL,
 consumed_at BIGINT
);

CREATE INDEX identity_challenges_user ON identity_challenges(user_id,purpose);

CREATE TABLE staff_invitations (
 id TEXT COLLATE "C" PRIMARY KEY,
 token_hash TEXT COLLATE "C" NOT NULL UNIQUE,
 business_id TEXT COLLATE "C" NOT NULL REFERENCES businesses(id),
 inviter_id TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 email TEXT COLLATE "C" NOT NULL,
 role TEXT COLLATE "C" NOT NULL CHECK(role IN ('manager','staff')),
 branch_id TEXT COLLATE "C",
 expires_at BIGINT NOT NULL,
 closed_at BIGINT,
 state TEXT COLLATE "C" NOT NULL CHECK(state IN ('pending','accepted','revoked')),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 CHECK((role='staff' AND branch_id IS NOT NULL) OR (role='manager' AND branch_id IS NULL))
);

CREATE INDEX staff_invitations_business ON staff_invitations(business_id,email,state);
