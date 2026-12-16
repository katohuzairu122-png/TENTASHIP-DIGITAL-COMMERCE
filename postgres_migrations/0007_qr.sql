CREATE TABLE qr_destinations (
 id TEXT COLLATE "C" PRIMARY KEY, business_id TEXT COLLATE "C" NOT NULL, catalogue_id TEXT COLLATE "C" NOT NULL,
 kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('business','branch','table','room','location','product','collection')),
 branch_id TEXT COLLATE "C", label TEXT COLLATE "C" NOT NULL, target_id TEXT COLLATE "C",
 status TEXT COLLATE "C" NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled','retired')),
 revision BIGINT NOT NULL DEFAULT 1, created_at BIGINT NOT NULL,
 UNIQUE(business_id,id),
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 CHECK((kind IN ('branch','table','room','location') AND branch_id IS NOT NULL AND target_id IS NULL) OR (kind IN ('product','collection') AND target_id IS NOT NULL AND branch_id IS NULL) OR (kind='business' AND branch_id IS NULL AND target_id IS NULL))
);

CREATE INDEX qr_business ON qr_destinations(business_id,id);

CREATE TABLE qr_daily_scans (
 business_id TEXT COLLATE "C" NOT NULL, qr_id TEXT COLLATE "C" NOT NULL, day TEXT COLLATE "C" NOT NULL, scans BIGINT NOT NULL CHECK(scans>0),
 PRIMARY KEY(business_id,qr_id,day), FOREIGN KEY(business_id,qr_id) REFERENCES qr_destinations(business_id,id)
);

CREATE FUNCTION trg_qr_immutable_target() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF NEW.id<>OLD.id OR NEW.business_id<>OLD.business_id OR NEW.catalogue_id<>OLD.catalogue_id OR NEW.kind<>OLD.kind OR NEW.branch_id IS DISTINCT FROM OLD.branch_id OR NEW.target_id IS DISTINCT FROM OLD.target_id OR NEW.label<>OLD.label OR OLD.status='retired' THEN
    RAISE EXCEPTION 'immutable QR destination' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER qr_immutable_target BEFORE UPDATE ON qr_destinations FOR EACH ROW EXECUTE FUNCTION trg_qr_immutable_target();
