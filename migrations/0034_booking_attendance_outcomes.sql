-- 05B-R02A: Independent booking attendance outcomes.
-- Attendance does not modify booking state or allocations.

CREATE TABLE booking_attendance_outcomes (
    business_id TEXT NOT NULL,
    request_id TEXT NOT NULL,

    outcome TEXT NOT NULL
        CHECK(outcome IN ('attended','no_show')),

    recorded_by TEXT NOT NULL
        REFERENCES users(id),

    request_revision INTEGER NOT NULL
        CHECK(
            typeof(request_revision) = 'integer'
            AND request_revision > 0
        ),

    reason TEXT
        CHECK(
            reason IS NULL
            OR length(trim(reason)) BETWEEN 1 AND 1000
        ),

    recorded_at INTEGER NOT NULL
        CHECK(
            typeof(recorded_at) = 'integer'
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

CREATE TRIGGER booking_attendance_validate_insert
BEFORE INSERT ON booking_attendance_outcomes
BEGIN

    SELECT RAISE(ABORT,'invalid attendance booking')
    WHERE NOT EXISTS (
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
          AND NEW.recorded_at <= unixepoch()
    );

    SELECT RAISE(ABORT,'invalid attendance actor')
    WHERE NOT EXISTS (
        SELECT 1
        FROM memberships m
        WHERE m.business_id = NEW.business_id
          AND m.user_id = NEW.recorded_by
    );

    SELECT RAISE(ABORT,'attendance already recorded')
    WHERE EXISTS (
        SELECT 1
        FROM booking_attendance_outcomes a
        WHERE a.business_id = NEW.business_id
          AND a.request_id = NEW.request_id
    );

END;

CREATE TRIGGER booking_attendance_no_update
BEFORE UPDATE ON booking_attendance_outcomes
BEGIN
    SELECT RAISE(ABORT,'immutable booking attendance');
END;

CREATE TRIGGER booking_attendance_no_delete
BEFORE DELETE ON booking_attendance_outcomes
BEGIN
    SELECT RAISE(ABORT,'immutable booking attendance');
END;
