-- TCDC-PROMO-P1: platform promotions for the public discovery page (administrator-authored, platform-level; NOT tenant data).
-- A promotion is a title, short text, one internal-page button and one image or short video with a required poster image for video.
-- Only a named-MFA institutional operator may change a promotion (enforced by the Worker; the actor is recorded on every event).
-- States: draft, published, archived. Archived is terminal. At most 5 promotions are published at once (trigger below).
-- Media bytes are canonical in private R2 under a content-addressed key; D1 holds metadata only. Media rows are immutable and never deleted
-- here, so published promotions can always be withdrawn and audited. The button target is an internal absolute path only; external URLs are
-- impossible by construction (no scheme; a second character of / or backslash, which browsers read as a host, is refused). Nothing here is a customer record, an order, or a payment capability.
CREATE TABLE promotion_media (
 id TEXT PRIMARY KEY CHECK(length(id)=32),
 kind TEXT NOT NULL CHECK(kind IN ('image','video')),
 content_type TEXT NOT NULL CHECK(content_type IN ('image/png','video/mp4')),
 size_bytes INTEGER NOT NULL CHECK(typeof(size_bytes)='integer' AND size_bytes BETWEEN 1 AND 2097152),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 r2_key TEXT NOT NULL UNIQUE CHECK(length(r2_key)=64),
 width INTEGER NOT NULL CHECK(typeof(width)='integer' AND width BETWEEN 1 AND 4096),
 height INTEGER NOT NULL CHECK(typeof(height)='integer' AND height BETWEEN 1 AND 4096),
 duration_ms INTEGER CHECK(duration_ms IS NULL OR (typeof(duration_ms)='integer' AND duration_ms BETWEEN 1 AND 30000)),
 alt_text TEXT NOT NULL CHECK(length(alt_text) BETWEEN 1 AND 200),
 created_by TEXT NOT NULL REFERENCES institutional_accounts(id), created_at INTEGER NOT NULL,
 CHECK((kind='image' AND content_type='image/png' AND duration_ms IS NULL) OR (kind='video' AND content_type='video/mp4' AND duration_ms IS NOT NULL))
);
CREATE TRIGGER promotion_media_immutable BEFORE UPDATE ON promotion_media BEGIN SELECT RAISE(ABORT,'immutable promotion media'); END;
CREATE TRIGGER promotion_media_no_delete BEFORE DELETE ON promotion_media BEGIN SELECT RAISE(ABORT,'promotion media is retained'); END;
CREATE TRIGGER promotion_media_cap BEFORE INSERT ON promotion_media WHEN (SELECT COUNT(*) FROM promotion_media)>=60 BEGIN SELECT RAISE(ABORT,'promotion media limit'); END;
CREATE TABLE promotions (
 id TEXT PRIMARY KEY CHECK(length(id)=32),
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 80),
 body TEXT NOT NULL CHECK(length(body) BETWEEN 0 AND 240),
 button_label TEXT NOT NULL CHECK(length(button_label) BETWEEN 1 AND 30),
 target_path TEXT NOT NULL CHECK(length(target_path) BETWEEN 1 AND 200 AND substr(target_path,1,1)='/' AND substr(target_path,2,1) NOT IN ('/','\') AND target_path NOT LIKE '%:%' AND target_path NOT LIKE '% %'),
 media_id TEXT NOT NULL REFERENCES promotion_media(id),
 poster_id TEXT REFERENCES promotion_media(id),
 position INTEGER NOT NULL CHECK(typeof(position)='integer' AND position BETWEEN 1 AND 99),
 state TEXT NOT NULL CHECK(state IN ('draft','published','archived')),
 revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>=1),
 created_by TEXT NOT NULL REFERENCES institutional_accounts(id),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, published_at INTEGER,
 CHECK((state='published' AND published_at IS NOT NULL) OR (state<>'published'))
);
CREATE INDEX promotions_public ON promotions(state,position);
CREATE TRIGGER promotions_media_kind_insert BEFORE INSERT ON promotions WHEN (SELECT kind FROM promotion_media WHERE id=NEW.media_id)='video' AND (NEW.poster_id IS NULL OR COALESCE((SELECT kind FROM promotion_media WHERE id=NEW.poster_id),'')<>'image') BEGIN SELECT RAISE(ABORT,'video needs an image poster'); END;
CREATE TRIGGER promotions_media_kind_update BEFORE UPDATE ON promotions WHEN (SELECT kind FROM promotion_media WHERE id=NEW.media_id)='video' AND (NEW.poster_id IS NULL OR COALESCE((SELECT kind FROM promotion_media WHERE id=NEW.poster_id),'')<>'image') BEGIN SELECT RAISE(ABORT,'video needs an image poster'); END;
CREATE TRIGGER promotions_image_no_poster BEFORE INSERT ON promotions WHEN (SELECT kind FROM promotion_media WHERE id=NEW.media_id)='image' AND NEW.poster_id IS NOT NULL BEGIN SELECT RAISE(ABORT,'poster is for video only'); END;
CREATE TRIGGER promotions_live_limit_insert BEFORE INSERT ON promotions WHEN NEW.state='published' AND (SELECT COUNT(*) FROM promotions WHERE state='published')>=5 BEGIN SELECT RAISE(ABORT,'promotion live limit'); END;
CREATE TRIGGER promotions_live_limit_update BEFORE UPDATE ON promotions WHEN NEW.state='published' AND OLD.state<>'published' AND (SELECT COUNT(*) FROM promotions WHERE state='published')>=5 BEGIN SELECT RAISE(ABORT,'promotion live limit'); END;
CREATE TRIGGER promotions_archived_terminal BEFORE UPDATE ON promotions WHEN OLD.state='archived' BEGIN SELECT RAISE(ABORT,'archived promotions are final'); END;
CREATE TRIGGER promotions_revision_step BEFORE UPDATE ON promotions WHEN NEW.revision<>OLD.revision+1 BEGIN SELECT RAISE(ABORT,'revision must advance by one'); END;
CREATE TRIGGER promotions_no_delete BEFORE DELETE ON promotions BEGIN SELECT RAISE(ABORT,'promotions are retained'); END;
CREATE TABLE promotion_events (
 id TEXT PRIMARY KEY CHECK(length(id)=32),
 promotion_id TEXT NOT NULL REFERENCES promotions(id),
 action TEXT NOT NULL CHECK(action IN ('create','edit','publish','withdraw','archive')),
 revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>=1),
 actor_account_id TEXT NOT NULL REFERENCES institutional_accounts(id),
 created_at INTEGER NOT NULL
);
CREATE INDEX promotion_events_by_promotion ON promotion_events(promotion_id,created_at);
CREATE TRIGGER promotion_events_immutable BEFORE UPDATE ON promotion_events BEGIN SELECT RAISE(ABORT,'promotion events are append-only'); END;
CREATE TRIGGER promotion_events_no_delete BEFORE DELETE ON promotion_events BEGIN SELECT RAISE(ABORT,'promotion events are append-only'); END;
