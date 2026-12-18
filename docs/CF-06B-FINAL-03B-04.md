# FINAL-03B/04 — partial runtime composition

Repairs the D1 allocation expression-depth failure by using independent CASE
branches rather than deep OR chains. Separates current product identity from
quantity/contract checks and adds explicit untracked ASCII variant support.
Unknown non-ASCII identities remain fail-closed. Guest conversion revocation
retains the immutable consent record and fences it through request revision.

Adds a D1-only application composition on existing institutional paths and
conversion revocation, with bounded strict JSON, no-store responses, explicit
test custody, trusted transport origin and restore quarantine. HTTP acceptance
uses an isolated loopback server and actual Miniflare database bindings. This is
not a deployed Workers runtime or a complete API port. Python remains the
authoritative application until all required routes and frontend acceptance
are completed; no production configuration, resource provisioning or cutover.
