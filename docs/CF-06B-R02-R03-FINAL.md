# R02/R03 continuation — variants and delivery

Extends the original schema D1 submission and allocation port with ASCII
variant SKU/options identity, variant price overrides, independent variant
stock, and UTC weekly stock windows. Delivery checkout checks the current
settings and applicable immutable zone/fee revisions in the same batch as
consent, order, and zone agreement creation. Delivery fulfilment supports
dispatch after explicit zone verification, failure history, retry and
completion. All operations remain local Miniflare only.

Not full parity: non-ASCII casefold, non-UTC schedules, made-to-order and
untracked allocation, QR submission, commercial reservation conversions
and application routing remain outside this slice. No real payment or
delivery execution, production migration, deployment or resource provisioning.
