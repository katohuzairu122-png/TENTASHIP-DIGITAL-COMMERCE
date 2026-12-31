CREATE TABLE business_profile_details (
 business_id TEXT COLLATE "C" PRIMARY KEY REFERENCES pcom_profiles(business_id),
 revision BIGINT NOT NULL CHECK(revision>0),
 description TEXT COLLATE "C" CHECK(description IS NULL OR length(trim(description)) BETWEEN 1 AND 300),
 accent TEXT COLLATE "C" NOT NULL CHECK(accent IN ('ink','forest','ocean','plum','sunset')),
 map_link TEXT COLLATE "C" CHECK(map_link IS NULL OR (length(map_link) BETWEEN 20 AND 300 AND substr(map_link,1,8)='https://')),
 updated_at BIGINT NOT NULL CHECK(TRUE AND updated_at>0)
);

CREATE TABLE catalogue_display_order (
 business_id TEXT COLLATE "C" NOT NULL,
 catalogue_id TEXT COLLATE "C" NOT NULL,
 position BIGINT NOT NULL CHECK(position>=0 AND position<1000),
 PRIMARY KEY(business_id,catalogue_id),
 FOREIGN KEY(business_id,catalogue_id) REFERENCES catalogues(business_id,id)
);

CREATE TABLE decision_notices (
 id TEXT COLLATE "C" PRIMARY KEY,
 business_id TEXT COLLATE "C" NOT NULL REFERENCES pcom_profiles(business_id),
 kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('first_business','first_menu','category_change')),
 outcome TEXT COLLATE "C" NOT NULL CHECK(outcome IN ('approved','corrections','rejected')),
 created_at BIGINT NOT NULL CHECK(TRUE AND created_at>0)
);

CREATE INDEX decision_notices_business ON decision_notices(business_id,created_at);

CREATE FUNCTION trg_decision_notices_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable decision notice' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER decision_notices_no_update BEFORE UPDATE ON decision_notices FOR EACH ROW EXECUTE FUNCTION trg_decision_notices_no_update();

CREATE FUNCTION trg_decision_notices_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable decision notice' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER decision_notices_no_delete BEFORE DELETE ON decision_notices FOR EACH ROW EXECUTE FUNCTION trg_decision_notices_no_delete();

CREATE TABLE decision_notice_reads (
 notice_id TEXT COLLATE "C" NOT NULL REFERENCES decision_notices(id),
 user_id TEXT COLLATE "C" NOT NULL REFERENCES users(id),
 read_at BIGINT NOT NULL CHECK(TRUE AND read_at>0),
 PRIMARY KEY(notice_id,user_id)
);

CREATE FUNCTION trg_decision_notice_reads_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable read mark' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER decision_notice_reads_no_update BEFORE UPDATE ON decision_notice_reads FOR EACH ROW EXECUTE FUNCTION trg_decision_notice_reads_no_update();

CREATE FUNCTION trg_decision_notice_reads_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable read mark' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER decision_notice_reads_no_delete BEFORE DELETE ON decision_notice_reads FOR EACH ROW EXECUTE FUNCTION trg_decision_notice_reads_no_delete();

CREATE FUNCTION trg_publication_reviews_decision_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF OLD.status='pending' AND NEW.status<>'pending' THEN
    INSERT INTO decision_notices(id,business_id,kind,outcome,created_at) VALUES (NEW.id,NEW.business_id,NEW.kind,NEW.status,(EXTRACT(EPOCH FROM clock_timestamp())::bigint));
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER publication_reviews_decision_notice AFTER UPDATE OF status ON publication_reviews FOR EACH ROW EXECUTE FUNCTION trg_publication_reviews_decision_notice();

CREATE TABLE ordering_preferences (
 business_id TEXT COLLATE "C" PRIMARY KEY REFERENCES pcom_profiles(business_id),
 revision BIGINT NOT NULL CHECK(revision>0),
 wants_orders BIGINT NOT NULL CHECK(wants_orders IN (0,1)),
 updated_at BIGINT NOT NULL CHECK(TRUE AND updated_at>0)
);
