# CF-06B-III/IV — original-schema lifecycle slice

Adds atomic standalone hold release, consumption, expiry and bounded expiry
sweep; guarded legacy order transitions other than acceptance; basic booking
confirmation/cancellation/completion and submitted-request rejection; guest
acceptance of an already persisted unexpired quotation. All run against the
original tables using the local Miniflare D1 binding. Tenant membership and
session predicates are evaluated inside the batch; immutable event rows and
state changes commit together. An additional identity-audit witness records
merchant actions; quote acceptance uses an internal event correlation marker.

Conservative scope: no commercial-managed hold lifecycle, scheduled stock
reconciliation or stock setup; no order submission, stock allocation or PCOM
checkout transitions; basic booking confirmation excludes businesses with any
shared-capacity group, PCOM profiles, service/industry rules, mobile service,
walk-ins, service allocations and QR destinations. No weighted shared capacity
or rescheduling port. Quotation submission, offer creation and quote-to-order
conversion remain unported. This is partial integration, not completion or
authorization of production D1. No HTTP routes or original migration changes.
