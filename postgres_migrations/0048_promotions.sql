CREATE TABLE promotion_media (
 id TEXT COLLATE "C" PRIMARY KEY CHECK(length(id)=32),
 kind TEXT COLLATE "C" NOT NULL CHECK(kind IN ('image','video')),
 content_type TEXT COLLATE "C" NOT NULL CHECK(content_type IN ('image/png','video/mp4')),
 size_bytes BIGINT NOT NULL CHECK(TRUE AND size_bytes BETWEEN 1 AND 2097152),
 sha256 TEXT COLLATE "C" NOT NULL CHECK(length(sha256)=64),
 r2_key TEXT COLLATE "C" NOT NULL UNIQUE CHECK(length(r2_key)=64),
 width BIGINT NOT NULL CHECK(TRUE AND width BETWEEN 1 AND 4096),
 height BIGINT NOT NULL CHECK(TRUE AND height BETWEEN 1 AND 4096),
 duration_ms BIGINT CHECK(duration_ms IS NULL OR (TRUE AND duration_ms BETWEEN 1 AND 30000)),
 alt_text TEXT COLLATE "C" NOT NULL CHECK(length(alt_text) BETWEEN 1 AND 200),
 created_by TEXT COLLATE "C" NOT NULL REFERENCES institutional_accounts(id), created_at BIGINT NOT NULL,
 CHECK((kind='image' AND content_type='image/png' AND duration_ms IS NULL) OR (kind='video' AND content_type='video/mp4' AND duration_ms IS NOT NULL))
);

CREATE FUNCTION trg_promotion_media_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable promotion media' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER promotion_media_immutable BEFORE UPDATE ON promotion_media FOR EACH ROW EXECUTE FUNCTION trg_promotion_media_immutable();

CREATE FUNCTION trg_promotion_media_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'promotion media is retained' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER promotion_media_no_delete BEFORE DELETE ON promotion_media FOR EACH ROW EXECUTE FUNCTION trg_promotion_media_no_delete();

CREATE FUNCTION trg_promotion_media_cap() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF (SELECT COUNT(*) FROM promotion_media)>=60 THEN
    RAISE EXCEPTION 'promotion media limit' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER promotion_media_cap BEFORE INSERT ON promotion_media FOR EACH ROW EXECUTE FUNCTION trg_promotion_media_cap();

CREATE TABLE promotions (
 id TEXT COLLATE "C" PRIMARY KEY CHECK(length(id)=32),
 title TEXT COLLATE "C" NOT NULL CHECK(length(title) BETWEEN 1 AND 80),
 body TEXT COLLATE "C" NOT NULL CHECK(length(body) BETWEEN 0 AND 240),
 button_label TEXT COLLATE "C" NOT NULL CHECK(length(button_label) BETWEEN 1 AND 30),
 target_path TEXT COLLATE "C" NOT NULL CHECK(length(target_path) BETWEEN 1 AND 200 AND substr(target_path,1,1)='/' AND substr(target_path,2,1) NOT IN ('/','\') AND target_path NOT LIKE '%:%' AND target_path NOT LIKE '% %'),
 media_id TEXT COLLATE "C" NOT NULL REFERENCES promotion_media(id),
 poster_id TEXT COLLATE "C" REFERENCES promotion_media(id),
 position BIGINT NOT NULL CHECK(TRUE AND position BETWEEN 1 AND 99),
 state TEXT COLLATE "C" NOT NULL CHECK(state IN ('draft','published','archived')),
 revision BIGINT NOT NULL CHECK(TRUE AND revision>=1),
 created_by TEXT COLLATE "C" NOT NULL REFERENCES institutional_accounts(id),
 created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, published_at BIGINT,
 CHECK((state='published' AND published_at IS NOT NULL) OR (state<>'published'))
);

CREATE INDEX promotions_public ON promotions(state,position);

CREATE FUNCTION trg_promotions_media_kind_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF (SELECT kind FROM promotion_media WHERE id=NEW.media_id)='video' AND (NEW.poster_id IS NULL OR COALESCE((SELECT kind FROM promotion_media WHERE id=NEW.poster_id),'')<>'image') THEN
    RAISE EXCEPTION 'video needs an image poster' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER promotions_media_kind_insert BEFORE INSERT ON promotions FOR EACH ROW EXECUTE FUNCTION trg_promotions_media_kind_insert();

CREATE FUNCTION trg_promotions_media_kind_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF (SELECT kind FROM promotion_media WHERE id=NEW.media_id)='video' AND (NEW.poster_id IS NULL OR COALESCE((SELECT kind FROM promotion_media WHERE id=NEW.poster_id),'')<>'image') THEN
    RAISE EXCEPTION 'video needs an image poster' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER promotions_media_kind_update BEFORE UPDATE ON promotions FOR EACH ROW EXECUTE FUNCTION trg_promotions_media_kind_update();

CREATE FUNCTION trg_promotions_image_no_poster() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF (SELECT kind FROM promotion_media WHERE id=NEW.media_id)='image' AND NEW.poster_id IS NOT NULL THEN
    RAISE EXCEPTION 'poster is for video only' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER promotions_image_no_poster BEFORE INSERT ON promotions FOR EACH ROW EXECUTE FUNCTION trg_promotions_image_no_poster();

CREATE FUNCTION trg_promotions_live_limit_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF NEW.state='published' AND (SELECT COUNT(*) FROM promotions WHERE state='published')>=5 THEN
    RAISE EXCEPTION 'promotion live limit' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER promotions_live_limit_insert BEFORE INSERT ON promotions FOR EACH ROW EXECUTE FUNCTION trg_promotions_live_limit_insert();

CREATE FUNCTION trg_promotions_live_limit_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF NEW.state='published' AND OLD.state<>'published' AND (SELECT COUNT(*) FROM promotions WHERE state='published')>=5 THEN
    RAISE EXCEPTION 'promotion live limit' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER promotions_live_limit_update BEFORE UPDATE ON promotions FOR EACH ROW EXECUTE FUNCTION trg_promotions_live_limit_update();

CREATE FUNCTION trg_promotions_archived_terminal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF OLD.state='archived' THEN
    RAISE EXCEPTION 'archived promotions are final' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER promotions_archived_terminal BEFORE UPDATE ON promotions FOR EACH ROW EXECUTE FUNCTION trg_promotions_archived_terminal();

CREATE FUNCTION trg_promotions_revision_step() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF NEW.revision<>OLD.revision+1 THEN
    RAISE EXCEPTION 'revision must advance by one' USING ERRCODE = '23514';
END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER promotions_revision_step BEFORE UPDATE ON promotions FOR EACH ROW EXECUTE FUNCTION trg_promotions_revision_step();

CREATE FUNCTION trg_promotions_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'promotions are retained' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER promotions_no_delete BEFORE DELETE ON promotions FOR EACH ROW EXECUTE FUNCTION trg_promotions_no_delete();

CREATE TABLE promotion_events (
 id TEXT COLLATE "C" PRIMARY KEY CHECK(length(id)=32),
 promotion_id TEXT COLLATE "C" NOT NULL REFERENCES promotions(id),
 action TEXT COLLATE "C" NOT NULL CHECK(action IN ('create','edit','publish','withdraw','archive')),
 revision BIGINT NOT NULL CHECK(TRUE AND revision>=1),
 actor_account_id TEXT COLLATE "C" NOT NULL REFERENCES institutional_accounts(id),
 created_at BIGINT NOT NULL
);

CREATE INDEX promotion_events_by_promotion ON promotion_events(promotion_id,created_at);

CREATE FUNCTION trg_promotion_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'promotion events are append-only' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER promotion_events_immutable BEFORE UPDATE ON promotion_events FOR EACH ROW EXECUTE FUNCTION trg_promotion_events_immutable();

CREATE FUNCTION trg_promotion_events_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'promotion events are append-only' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER promotion_events_no_delete BEFORE DELETE ON promotion_events FOR EACH ROW EXECUTE FUNCTION trg_promotion_events_no_delete();
