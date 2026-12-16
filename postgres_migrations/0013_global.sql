CREATE TABLE business_regions (
 business_id TEXT COLLATE "C" PRIMARY KEY REFERENCES businesses(id), locale TEXT COLLATE "C" NOT NULL,
 region TEXT COLLATE "C" NOT NULL, currency TEXT COLLATE "C" NOT NULL, revision BIGINT NOT NULL CHECK(revision>0), updated_at BIGINT NOT NULL
);

CREATE TABLE policy_drafts (
 id TEXT COLLATE "C" PRIMARY KEY, kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('terms','privacy','retention','regulatory')),
 region TEXT COLLATE "C" NOT NULL, version BIGINT NOT NULL CHECK(version>0), content TEXT COLLATE "C" NOT NULL,
 content_sha256 TEXT COLLATE "C" NOT NULL, actor TEXT COLLATE "C" NOT NULL, created_at BIGINT NOT NULL,
 UNIQUE(kind,region,version)
);

CREATE FUNCTION trg_policy_drafts_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable policy draft' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER policy_drafts_no_update BEFORE UPDATE ON policy_drafts FOR EACH ROW EXECUTE FUNCTION trg_policy_drafts_no_update();

CREATE FUNCTION trg_policy_drafts_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable policy draft' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER policy_drafts_no_delete BEFORE DELETE ON policy_drafts FOR EACH ROW EXECUTE FUNCTION trg_policy_drafts_no_delete();
