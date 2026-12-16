# Batch 20 — Release candidate validation

Version 0.20.0 — local prototype only. Production NO-GO.

- 256/256 automated tests in one final regression run (249 inherited + 7 new). Initial run had one overly specific nested-JSON assertion; corrected to cover both parser rejection and field rejection, with a mocked recursion fault to exercise the new handler. Initial evidence retained.
- Twelve inherited smoke scripts (08–19) passed 231 functional HTTP checks; QR SVG independent raster/decode also passed. New rehearsal passed 11 additional HTTP checks. 300 lightweight benchmark requests passed; see raw timings, not production targets.
- Browser attempt blocked by ERR_BLOCKED_BY_ADMINISTRATOR. No browser certification.
- All 14 migrations unchanged; fresh and repeat migrations, database-only backup, isolated restoration and source preservation verified. Existing recovery regression tests also verify administrator/integration credential revocation.
- JS syntax checks passed. Added schema manifest readiness, direct configuration guard, JSON recursion protection and read-only release preflight. No migrations added.
- 13 blocking workstreams and eight pending owner decision groups in BATCH-20-RELEASE-BLOCKERS.md. No production deployment, external integration, financial transaction, owner release authorization or infrastructure expenditure.
