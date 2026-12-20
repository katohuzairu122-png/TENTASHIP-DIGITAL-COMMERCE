# TCDC-CI-04 — native runtime work in progress

The service-rule module remains inactive until native booking allocation, conflict checks and UI behavior are integrated. Pipeline #7 demonstrated the browser regression caused by exposing the route prematurely; commit 391242c restored the existing behavior. The corrected draft now validates calendar dates and has focused Node tests. The direct tests cover input normalization only, not D1 writes or authenticated HTTP acceptance.

Remaining: service rule transaction and tenant tests; public discovery; booking submission, confirmation and reschedule with immutable allocations, shared capacity and concurrency; walk-in queue transitions; three-browser acceptance; hosted CircleCI pass; development register reconciliation. No deployment, migration or release approval is implied.
