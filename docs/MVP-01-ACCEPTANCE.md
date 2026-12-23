# MVP-01 — Acceptance evidence (local synthetic; hosted results recorded in the completion report)

All runs are on disposable synthetic data (Miniflare D1/workerd, local browsers). They are not production, staging, performance, WCAG or penetration-test results.

| Check | Command | Result |
|---|---|---|
| Worker/D1 native suite | `node --test cloudflare/rehearsal/*.test.mjs` | 73 tests, 72 pass, 0 fail, 1 skipped (browser test is env-gated) |
| Integrated launch journey | `cloudflare/rehearsal/mvp-journey.test.mjs` | PASS: register → catalogue → priced product → tracked stock → publish → guest order (idempotent, tamper rejected) → accept (stock consumed) → fulfil → offline receipt (cap enforced) → tracking; guest cancel; cross-tenant 404; unpublish keeps tracking |
| Account security | `cloudflare/rehearsal/account-security.test.mjs` | PASS: current password verified, weak/unchanged/unknown-field rejected, every session of the account revoked atomically, hash format kept, other accounts unaffected |
| Service scheduling | `service-schedule.test.mjs` | 7 tests PASS, including mobile mode fail-closed |
| Python suite | `python -m pytest tests` | 514 passed |
| Source guard / migration pins | `ipt01_source_guard.py`, `ipt02_compile_schema.py --check` | PASS (27 baseline, 34 total, 34 PG counterparts) |
| Localization | dictionary tests, `scripts/i18n_coverage.py` | 308 messages, 0 untranslated wrapped literals |
| DOM contract | `node scripts/pcom_b03_final_js_test.cjs` | 31/31 |
| Browser acceptance | `attendance-browser.test.mjs` with `TCDC_BROWSER` | 53 assertions × Chromium 158, Firefox 162, WebKit 27.2: 0 failed (includes account-security panel, RTL, 320–1440 px overflow, dialog focus, native service route) |
| Concurrency / transaction integrity | existing atomic/allocation/booking-collision tests in the suite | PASS (inside the 72) |
| Recovery / rollback rehearsal | `infrastructure-recovery`, `recovery-tamper` tests | PASS (local database-only rehearsal; no production recovery claim) |
| PostgreSQL 16 | hosted `PostgreSQL 16 disposable acceptance` job | see completion report |
