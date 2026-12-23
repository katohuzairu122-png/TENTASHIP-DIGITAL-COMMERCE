# NEW-TDC-06 — Operational and security acceptance (local evidence only)

Evidence run 2026-12-23 on this checkout after NEW-TDC-05 changes (not yet hosted CI):
| Check | Result |
|---|---|
| Worker/D1 suite `node --test cloudflare/rehearsal/*.test.mjs` | 86 tests, 84 pass, 0 fail, 2 env-gated skips |
| `python3 -m pytest -q` | 520 passed (35 subtests) |
| DOM contract `scripts/pcom_b03_final_js_test.cjs` | 31 |
| `ipt01_source_guard.py` | PASS (601 tracked files; 27 baseline, 35 sequential migrations) |
| `ipt02_compile_schema.py --check` | PASS (35 counterparts) |

Security review (code reading, not independent testing): recovery secrets 256-bit, SHA-256 at rest, single-use, superseded, fragment-delivered; responses identical for known/unknown; rate limited; sessions revoked on reset; security events append-only and secret-free; timing channel reduced (NEW-TDC-05 §4).

Not performed (blocked by environment or authorization): hosted staging migration of 0035; live email delivery; real-device, WCAG and native fr/ar review; independent penetration test; rotation of the exposed staging credential (user action); production capacity/DR; RB-01–13 closure. Browser acceptance (3 engines) ran at 079e439 and is re-run by hosted CI.
