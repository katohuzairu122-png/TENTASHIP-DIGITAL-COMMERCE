CREATE TABLE business_regions (
 business_id TEXT PRIMARY KEY REFERENCES businesses(id), locale TEXT NOT NULL,
 region TEXT NOT NULL, currency TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0), updated_at INTEGER NOT NULL
);
CREATE TABLE policy_drafts (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('terms','privacy','retention','regulatory')),
 region TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0), content TEXT NOT NULL,
 content_sha256 TEXT NOT NULL, actor TEXT NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(kind,region,version)
);
CREATE TRIGGER policy_drafts_no_update BEFORE UPDATE ON policy_drafts BEGIN
 SELECT RAISE(ABORT,'immutable policy draft');
END;
CREATE TRIGGER policy_drafts_no_delete BEFORE DELETE ON policy_drafts BEGIN
 SELECT RAISE(ABORT,'immutable policy draft');
END;
