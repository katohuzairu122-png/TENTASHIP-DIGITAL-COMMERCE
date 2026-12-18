# FINAL-04F/05E — advanced authoring and customer storefront slice

Adds ASCII-safe variant editing with immutable inventory identity protection, group creation, collection links/unlinks, entry rename, variant stock and validated UTC availability windows, QR creation/status/analytics and public snapshot resolution. GET scans increment aggregate counters atomically; HEAD does not. QR destinations remain scoped to their published products/collections. Existing commerce.js is served and connected to store basket and personal checkout pages.

Still excluded: non-ASCII variant parity, non-UTC schedule mutations, media/storage, full group and entry editing/deletion, republishing parity, SVG generation/physical QR acceptance, QR-scoped interactive order submission, full customer browser and governance acceptance. No production resources, migration changes or activation. Existing Python runtime remains authoritative.
