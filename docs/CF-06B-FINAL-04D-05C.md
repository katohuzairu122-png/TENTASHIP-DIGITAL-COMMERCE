# FINAL-04D/05C — bounded onboarding and authoring

Private PCOM registration and additional profile creation use atomic D1 batches
with existing account, membership, default location, profile creation receipt and
audit records. Existing login, account/profile/location reads, extra location
creation, basic catalogue authoring, revision-controlled base product details,
stock initialization and reconciliation, storefront reservation, alias resolution
and browse-only publication use original HTTP paths. The existing PCOM frontend
is served unchanged; unsupported controls remain unavailable and must not be
treated as validated. Public rendering escapes all text and omits private data,
media and unported commerce controls.

Limitations: base product details and stock creation only; variant authoring,
media, scheduling mutation, group/link/entry editing, full republishing parity,
checkout settings mutation, ordering/request-mode settings, QR routing, commerce
HTML, remaining PCOM screens and browser acceptance are incomplete. The original
Python service remains authoritative. No production cutover or schema modification.
