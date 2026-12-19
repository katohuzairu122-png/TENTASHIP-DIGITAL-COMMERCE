import {
  AUTH,
  atomic,
  hashToken,
  randomId,
  requireId
} from './commercial-d1.mjs';

export const ELIGIBLE = `
  r.kind IN ('appointment','table','room')
  AND r.state IN ('confirmed','completed')
  AND r.resource_id IS NOT NULL
  AND r.starts_at IS NOT NULL
  AND r.ends_at IS NOT NULL
  AND r.ends_at > r.starts_at
  AND r.ends_at <= unixepoch()
`;

// Merchant-facing attendance state. Customer views never receive this value.
export const ATTENDANCE_STATUS = `
  CASE
    WHEN o.outcome IS NOT NULL THEN o.outcome
    WHEN r.kind IN ('appointment','table','room')
      AND r.state IN ('confirmed','completed')
      AND r.resource_id IS NOT NULL
      AND r.starts_at IS NOT NULL
      AND r.ends_at IS NOT NULL
      AND r.ends_at > r.starts_at
      AND r.ends_at <= unixepoch() THEN 'awaiting_recording'
    WHEN r.kind IN ('appointment','table','room')
      AND r.state IN ('confirmed','completed')
      AND r.ends_at > unixepoch() THEN 'not_yet_eligible'
    ELSE 'unavailable'
  END
`;

function validate(data) {
  if (!data || typeof data !== 'object') {
    throw Error('invalid_request');
  }

  const keys = Object.keys(data).sort().join(',');

  if (
    keys !== 'expected_revision,outcome' &&
    keys !== 'expected_revision,outcome,reason'
  ) {
    throw Error('invalid_request');
  }

  if (!['attended','no_show'].includes(data.outcome)) {
    throw Error('invalid_request');
  }

  if (
    !Number.isSafeInteger(data.expected_revision) ||
    data.expected_revision < 1
  ) {
    throw Error('invalid_request');
  }

  if (
    data.reason !== undefined &&
    data.reason !== null &&
    (
      typeof data.reason !== 'string' ||
      data.reason.trim().length < 1 ||
      Array.from(data.reason.trim()).length > 1000 ||
      /[\x00-\x08\x0b-\x1f\x7f\ud800-\udfff]/u.test(data.reason)
    )
  ) {
    throw Error('invalid_request');
  }

  return {
    outcome: data.outcome,
    revision: data.expected_revision,
    reason: data.reason == null
      ? null
      : data.reason.trim()
  };
}

export async function recordBookingAttendance(
  db,
  token,
  business,
  request,
  data
) {
  requireId(business);
  requireId(request);

  const input = validate(data);
  const hash = await hashToken(token);
  const audit = randomId();

  const results = await atomic(db, [
    db.prepare(`
      INSERT INTO identity_audit
      SELECT
        ?,
        r.business_id,
        a.user_id,
        ?,
        r.id,
        unixepoch()
      FROM commercial_requests r
      JOIN (${AUTH}) a
      WHERE r.business_id=?
        AND r.id=?
        AND r.revision=?
        AND ${ELIGIBLE}
        AND NOT EXISTS (
          SELECT 1
          FROM booking_attendance_outcomes o
          WHERE o.business_id=r.business_id
            AND o.request_id=r.id
        )
    `).bind(
      audit,
      'booking.attendance.' + input.outcome,
      business,
      hash,
      business,
      request,
      input.revision
    ),

    db.prepare(`
      INSERT INTO booking_attendance_outcomes (
        business_id,
        request_id,
        outcome,
        recorded_by,
        request_revision,
        reason,
        recorded_at
      )
      SELECT
        r.business_id,
        r.id,
        ?,
        a.actor_id,
        r.revision,
        ?,
        a.created_at
      FROM commercial_requests r
      JOIN identity_audit a
        ON a.business_id=r.business_id
        AND a.target_id=r.id
      WHERE a.id=?
        AND r.business_id=?
        AND r.id=?
        AND r.revision=?
        AND ${ELIGIBLE}
    `).bind(
      input.outcome,
      input.reason,
      audit,
      business,
      request,
      input.revision
    ),

    db.prepare(`
      SELECT
        o.request_id,
        o.outcome,
        o.recorded_by,
        o.request_revision,
        o.reason,
        o.recorded_at
      FROM booking_attendance_outcomes o
      JOIN identity_audit a
        ON a.business_id=o.business_id
        AND a.target_id=o.request_id
        AND a.actor_id=o.recorded_by
      WHERE a.id=?
        AND o.business_id=?
        AND o.request_id=?
    `).bind(audit,business,request)
  ]);

  if (
    results[0].meta.changes !== 1 ||
    results[1].meta.changes !== 1 ||
    results[2].results.length !== 1
  ) {
    throw Error('request_unavailable_or_stale');
  }

  return results[2].results[0];
}

export async function getBookingAttendance(
  db,
  token,
  business,
  request
) {
  requireId(business);
  requireId(request);

  const hash = await hashToken(token);

  const results = await atomic(db, [
    db.prepare(`
      SELECT
        r.id AS request_id,
        r.kind,
        r.state,
        r.revision,
        CASE
          WHEN ${ELIGIBLE}
          AND o.request_id IS NULL
          THEN 1 ELSE 0
        END AS eligible,
        ${ATTENDANCE_STATUS} AS status,
        (SELECT m.role FROM memberships m
          WHERE m.business_id=o.business_id
            AND m.user_id=o.recorded_by) AS recorded_by_role,
        o.outcome,
        o.recorded_by,
        o.request_revision,
        o.reason,
        o.recorded_at
      FROM commercial_requests r
      LEFT JOIN booking_attendance_outcomes o
        ON o.business_id=r.business_id
        AND o.request_id=r.id
      WHERE r.business_id=?
        AND r.id=?
        AND r.kind IN ('appointment','table','room')
        AND EXISTS (${AUTH})
    `).bind(
      business,
      request,
      business,
      hash
    )
  ]);

  if (results[0].results.length !== 1) {
    throw Error('request_unavailable_or_stale');
  }

  const row = results[0].results[0];

  return {
    ...row,
    eligible: Boolean(row.eligible)
  };
}
