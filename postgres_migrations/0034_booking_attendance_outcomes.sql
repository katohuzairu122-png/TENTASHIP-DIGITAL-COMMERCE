CREATE TABLE booking_attendance_outcomes (
    business_id TEXT COLLATE "C" NOT NULL,
    request_id TEXT COLLATE "C" NOT NULL,

    outcome TEXT COLLATE "C" NOT NULL
        CHECK(outcome IN ('attended','no_show')),

    recorded_by TEXT COLLATE "C" NOT NULL
        REFERENCES users(id),

    request_revision BIGINT NOT NULL
        CHECK(
            TRUE
            AND request_revision > 0
        ),

    reason TEXT COLLATE "C"
        CHECK(
            reason IS NULL
            OR length(trim(reason)) BETWEEN 1 AND 1000
        ),

    recorded_at BIGINT NOT NULL
        CHECK(
            TRUE
            AND recorded_at > 0
        ),

    PRIMARY KEY(business_id,request_id),

    FOREIGN KEY(business_id,request_id)
        REFERENCES commercial_requests(business_id,id)
);

CREATE INDEX booking_attendance_recorded
ON booking_attendance_outcomes(
    business_id,
    recorded_at
);

CREATE FUNCTION trg_booking_attendance_validate_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
IF NOT EXISTS (
        SELECT 1
        FROM commercial_requests r
        WHERE r.business_id = NEW.business_id
          AND r.id = NEW.request_id
          AND r.kind IN ('appointment','table','room')
          AND r.state IN ('confirmed','completed')
          AND r.resource_id IS NOT NULL
          AND r.starts_at IS NOT NULL
          AND r.ends_at IS NOT NULL
          AND r.ends_at > r.starts_at
          AND r.revision = NEW.request_revision
          AND r.ends_at <= NEW.recorded_at
          AND NEW.recorded_at <= (EXTRACT(EPOCH FROM clock_timestamp())::bigint)
    ) THEN RAISE EXCEPTION 'invalid attendance booking' USING ERRCODE = '23514'; END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM memberships m
        WHERE m.business_id = NEW.business_id
          AND m.user_id = NEW.recorded_by
    ) THEN RAISE EXCEPTION 'invalid attendance actor' USING ERRCODE = '23514'; END IF;

    IF EXISTS (
        SELECT 1
        FROM booking_attendance_outcomes a
        WHERE a.business_id = NEW.business_id
          AND a.request_id = NEW.request_id
    ) THEN RAISE EXCEPTION 'attendance already recorded' USING ERRCODE = '23514'; END IF;
RETURN NEW;
END;
$$;
CREATE TRIGGER booking_attendance_validate_insert BEFORE INSERT ON booking_attendance_outcomes FOR EACH ROW EXECUTE FUNCTION trg_booking_attendance_validate_insert();

CREATE FUNCTION trg_booking_attendance_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable booking attendance' USING ERRCODE = '23514';
RETURN NEW;
END;
$$;
CREATE TRIGGER booking_attendance_no_update BEFORE UPDATE ON booking_attendance_outcomes FOR EACH ROW EXECUTE FUNCTION trg_booking_attendance_no_update();

CREATE FUNCTION trg_booking_attendance_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
RAISE EXCEPTION 'immutable booking attendance' USING ERRCODE = '23514';
RETURN OLD;
END;
$$;
CREATE TRIGGER booking_attendance_no_delete BEFORE DELETE ON booking_attendance_outcomes FOR EACH ROW EXECUTE FUNCTION trg_booking_attendance_no_delete();
