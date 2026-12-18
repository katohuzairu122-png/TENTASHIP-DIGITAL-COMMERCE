# CF-06B — first original-schema commerce integration

This isolated internal repository port uses the existing 33 migrated tables,
not the probe schema. It performs session-hash authentication, owner/manager
tenant-scoped bounded metadata reads across business, catalogue, product,
stock, order, requests (including booking and quotes), receipt and licence
domains, session revocation, and atomic catalogue withdrawal/archive with
audit and expected revision. No generic SQL endpoint, HTTP route, production
configuration, database fallback, or change to the Python engine is included.
The runtime test proves original-table reads, stale/foreign/staff denial,
concurrent revision conflict, rollback, and quarantine handling.

This is NOT full authoritative integration. Password verification and account
creation, catalogue publication, inventory allocation/holds, order/booking/
quote state machines, licensing and institutional MFA mutations still require
domain-specific transactional ports or another compatible durable execution
architecture. Metadata lists are bounded summaries, not substitutes for domain
API response contracts. Do not route real application traffic to this module.
Miniflare is local acceptance only, not live distributed validation.
The choice of D1 command batches is provisional, pending end-to-end parity
and owner release authorization.
