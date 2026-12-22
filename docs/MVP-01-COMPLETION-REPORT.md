# MVP-01 — Completion report

Branch `claude/blissful-meitner-x4hxcw`, draft PR #65. Functional head **374a1bd** (a later docs-only commit records this report).

## Status: IMPLEMENTED — HOSTED GITHUB ACTIONS PASSED — NOT YET CLASSIFIABLE AS FINAL MVP COMPLETE
Technically ready for controlled staging acceptance **on synthetic data**, subject to Owner authorization of any staging deployment. The Owner's final classification string is not claimed because launch-critical items remain open (below).

## Delivered in MVP-01
- Authenticated password change (current password verified, atomic replacement + revocation of all the account's sessions, rate limited) and "End all sessions"; UI on the profile list; tests.
- Integrated launch-journey test through the real Worker route table and D1.
- Mobile services disabled in UI (server already rejects).
- MVP scope, blocker, backlog, acceptance docs and CLAUDE.md governance.
- Carried from TCDC-68: native service scheduling, message localization layer.

## Evidence
Local: Worker/D1 suite 73 tests (72 pass, 1 env-gated skip); pytest 514 pass; source guard and migration pins PASS; DOM contract 31/31; browser acceptance 53 assertions on Chromium/Firefox/WebKit; five Python-runtime browser scripts PASS.
Hosted GitHub Actions on 374a1bd: all 11 checks success (Python 3.11/3.13, container, runtime, d1-runtime, atomic-probe, PostgreSQL 16, escrow ×2, portable-windows, browser).
An earlier head (bd3c3dc) failed the hosted `browser` job: "Sign out everywhere" made the sign-out locator ambiguous. Root cause fixed by renaming the control; tests unchanged.
CircleCI: runs for this branch were recorded as `not_run` (not executed); not used as evidence. Azure not run.

## Open (see MVP-01-BLOCKER-REGISTER.md)
Self-service recovery/verification (email provider, Owner authorization), payments/legal, staging/infra decisions, privacy/retention, WCAG/real-device, independent security test, fr/ar review. Production NO-GO. No deployment, remote migration or provider activation occurred.
