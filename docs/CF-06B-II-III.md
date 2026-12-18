# CF-06B-II/III — local original-schema command ports

Node-only credential hashing matches the existing Python scrypt format;
rate counters, registration, password recheck at session issuance and legacy
business creation use D1. Origin keys must be supplied by trusted server code.
No real email verification, PCOM onboarding, recovery or invitations are
ported. No production Worker Node compatibility or password cost acceptance
is asserted.

Publication from draft builds its snapshot inside the atomic D1 batch, checks
revision, session, tenant, licence policy and PCOM publication eligibility,
and preserves immutable catalogue versions. Published-to-published refresh
and semantic unchanged-snapshot detection are not yet supported.

Inventory supports existing unscheduled stock reservations with a guarded
capacity query, atomic event and revision update, and replay conflict checks.
Expired holds are deliberately refused for new holds until sweep is ported.
Scheduled stock, stock creation, reconciliation, release, consumption, and
order/booking integration remain unported. No real HTTP route is enabled.
Local Miniflare CI includes actual-schema contention and Python hash parity.
No migrations, provider resources, live traffic or deployment are authorized.
