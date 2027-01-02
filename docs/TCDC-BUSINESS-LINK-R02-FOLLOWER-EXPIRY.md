# TCDC Business Link R02 — follower expiry (local implementation; owner release gate closed)

Base: PR #175, exact head `7ad2a9559930d65d04389e790854a81b0a6aeb28`. Owner approved 24-month retention with explicit renewal. This document supersedes the undecided retention options in the earlier hardening record. No real cleanup, scheduled task, provider activation, push, CI dispatch, migration application or deployment is authorized here.

## Policy and interface

- An existing record is a pseudonymous browser key hash and an immutable creation timestamp. It counts as an **active follow** strictly before its expiry, calculated in UTC as creation + 24 calendar months. SQLite default rollover: a February 29 consent expires March 1 two years later at the same UTC time. Equality is expired.
- Expired records do not count in merchant insights. An ordinary follow retry of an expired key receives 409 `follow_expired`; neither loading a page nor opening Details renews it. Only a holder's explicit **Follow again** action can renew a matching expired consent, if the business is still eligible.
- POST status is keyed and rate-limited; missing keys yield the same response whether or not the business exists. The status is a holder lookup, not a public listing or marketing capability. Keys remain in request bodies, never URLs, logs, notifications or analytics. New follows and renewal require the same publication and tenant eligibility; removal does not require publication (the existing global restore quarantine and rate limit still apply).
- The existing browser storage entry optionally retains a public business label so the user can identify the record in the existing Discover Home's **My saved follows** control. Holder removal works from Home even if the storefront is no longer public. For legacy entries without a name, the last eight characters of the business ID are shown; a later reachable storefront visit can fill the label. No additional account, database, customer identity or messaging service.
- Explicit renewal uses the same per-business key, expected creation timestamp and an atomic expired-row replacement. A stale request cannot replace a later expired consent period. A successful retry never moves the current active timestamp. If the old row is already physically removed, a status lookup returns missing and an explicit new follow is required.
- The existing 100,000-row trigger remains unchanged (a technical physical-storage ceiling, not a new approved merchant limit). Expired rows occupy physical slots until explicitly renewed, removed by the holder, or separately authorized cleanup. No implicit deletion of active rows.

## UWS-05 compliance

| Stage | Follow / renew | Holder removal |
|---|---|---|
| START | Open storefront Details; existing local key triggers status only | Details or Discover Home → My saved follows |
| INPUT | Choose Follow this business or Follow again | Select the saved business |
| REVIEW | Visible anonymous 24-month duration and no-messaging notice; status identifies expiry | Label and explicit Remove saved follow / Following. Tap to stop |
| EXECUTE | Explicit button; persist key before send; eligibility, throttling, timestamp and atomic insert/replacement | POST remove for that key and business; idempotent, no publication prerequisite |
| FINISH AND RETURN | Status announces success; active button returns to ready state; Close returns to menu | Confirm success, clear local key only after acknowledgment, return to ready list/menu; retry on failure |

No extra dialogs or repeated automatic submission. Status errors offer retry and holder removal; storage failure prevents new consent from being sent. Keyboard, language and responsive checks are recorded in local evidence; native review, physical-phone and WCAG audit remain separate.

## Physical cleanup (not activated)

`scripts/follower-expiry-rehearsal.mjs` is a local synthetic-test-only module, not imported by a Worker, exposed as a route or scheduled. Default is a bounded aggregate dry run for one explicit business. The local test executes a bounded delete (1–1,000 maximum rows per call), rechecks expiry, tenant and restore guard, and emits only the removed count and business scope to existing append-only `platform_events` atomically. No raw key/hash is exposed in audit. The test proves tenant isolation and preservation of active records. This is **not** a live retention job.

Before approving actual cleanup, decide schedule, batch limits, audit retention, quota/latency budget, monitoring, backup/recovery treatment of expired rows, and operational authorization. Logical expiry operates in the runtime candidate; physical deletion still awaits separate authorization. No migration or release pin changed; staging 0052 remains prepared but not executed in this handoff. Production remains NO-GO.
