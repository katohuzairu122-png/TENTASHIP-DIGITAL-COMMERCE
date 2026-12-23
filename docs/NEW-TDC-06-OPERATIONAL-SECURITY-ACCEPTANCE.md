# NEW-TDC-06 — Operational and security acceptance (local evidence; hosted result recorded in NEW-TDC-07)

Run 2026-12-23 on the change set after `main` 79000f7.
| Check | Result |
|---|---|
| `node --test cloudflare/rehearsal/*.test.mjs` | 92 tests, 89 pass, 0 fail, 3 browser tests skipped unless `TCDC_D1_BROWSER=1` |
| `python3 -m pytest -q` | 520 passed (35 subtests) |
| DOM contract `scripts/pcom_b03_final_js_test.cjs` | 31/31 |
| Real-browser acceptance, 3 engines (Chromium 158, Firefox 162, WebKit 27.2) | attendance 53/53, recovery 19/19, merchant MFA UI 16 checks, all engines, 0 failed |
| Migration upgrade rehearsal 0034→0036 (`upgrade-0035-0036.test.mjs`) | PASS |
| PostgreSQL 16 disposable cluster, 20 acceptance scripts (ipt02…ipt05_final_iii) | all rc=0 locally (36 migrations, 104 tables, 86 triggers); ipt03e not run locally |
| `ipt01_source_guard.py` / `ipt02_compile_schema.py --check` / `i18n_coverage.py` | PASS (27 baseline, 36 sequential; 36 counterparts; 0 untranslated) |

Security tests added: MFA replay fence, concurrent login single winner, per-account rate limiting of code guessing, MFA survives password reset, cross-account isolation, sealed seed / digest-only recovery codes, immutable MFA events, recovery-delivery deferral. Existing: tenant isolation, oversell race, immutability, rate limits, session revocation.

Defect found and fixed during this block: the shared client treated any 401 as session expiry, so a wrong 6-digit code signed the user out; now only `authentication_required` does. A UI refactor first broke the attendance acceptance checks (a second password field inside the security card); the MFA UI was moved to its own card rather than changing the test.
Note: one hosted `d1-runtime` run failed once on a Miniflare internal serialisation assertion in an unrelated test and passed on the single permitted re-run; no code change.

Not performed (EXTERNAL): staging migration/deployment, live email delivery, recovery/verification on staging accounts, real-device and WCAG review, native fr/ar review, independent penetration test, load/soak, signed Owner decision, rotation of the exposed staging credential (user action; see NEW-TDC-06-STAGING-MIGRATION-AND-EMAIL.md).
