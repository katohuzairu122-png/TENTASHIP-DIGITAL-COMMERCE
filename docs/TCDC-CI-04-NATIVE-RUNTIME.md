# TCDC-CI-04 — native runtime in progress

Service rule configuration and service interval validation are implemented as inactive modules. The interval function checks allowed mode, minute-aligned duration, local windows, closed dates, buffers and rejects timezone transitions conservatively. Focused tests run in the native CircleCI glob.

The route remains inactive because generic request submission/confirmation deliberately excludes personal Commerce profiles with service rules. Before activating: add service-specific request submission and immutable D1 allocation, occupancy and shared-capacity checks inside the same atomic command; handle reschedule and walk-ins; verify tenant/revision races with D1 fixtures; update browser acceptance for the working UI. Do not claim staging or production readiness from these pure tests.
