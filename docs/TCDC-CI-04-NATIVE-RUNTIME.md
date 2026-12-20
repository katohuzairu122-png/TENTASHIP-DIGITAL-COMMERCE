# TCDC-CI-04 — native runtime work in progress

This branch adds a guarded merchant service-rule configuration API. GET and PUT require a live owner/manager session, an appointment resource in a personal Commerce profile, and a matching service catalogue entry. PUT validates rule revision, timezone, windows, closures and duration; it writes with an authorization predicate and an audit witness in one D1 batch.

**Incomplete:** The native booking submission, publication discovery, service allocations, walk-in transitions and shared capacity conflict checks remain unavailable. The existing generic booking guard deliberately rejects configured service rules. The new API must not be treated as a scheduling release. Synthetic tests and three-browser acceptance for these paths are still required. Existing staging and production release decisions remain separate.
