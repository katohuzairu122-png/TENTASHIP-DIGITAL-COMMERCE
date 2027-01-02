# UWS-05 — Universal Five-Step Workflow Standard (Owner-stated 2027-01-02)

Every button, feature and operational process passes five stages. Stages may be combined or adjusted but must not be skipped logically.

1. START — initiate (entry point; immediate navigation feedback).
2. INPUT — collect required information (labelled, validated, autofill off for private data).
3. REVIEW — validate and confirm where the outcome matters (totals, consent, destructive or outward actions).
4. EXECUTE — authorise and process (server-authoritative, idempotent, permission-checked; the triggering control is disabled while running).
5. FINISH — confirm, terminate and return or redirect (success state, failure state with plain wording, defined destination).

Every control needs: a valid action, its permission, a success state, a failure state, a completion destination, and protection against duplicate or repeated execution. Navigation must respond immediately. No workflow may end undefined.

## Compliance assessment method
For each customer or merchant workflow record: START control, INPUT fields, REVIEW step, EXECUTE guard (idempotency key / disabled button / revision check), FINISH destination. Automated evidence: `scripts/customer_order_baseline.sh` (ENGINE checks) and browser scripts; untested workflows are reported as NOT VERIFIED.

## Customer ordering — assessed (local synthetic browser evidence)
| Workflow | START | INPUT | REVIEW | EXECUTE guard | FINISH |
|---|---|---|---|---|---|
| Order | Add to basket / Order now | collection or delivery, name, phone | 3. Review total + agreement | 64-hex request key, button disabled, server idempotency | confirmation with private key, See my order, Back to menu |
| My orders | Orders tab | saved on device | order cards | read-only, Remove is local | card list / empty note |
| Notification channels | Order page | consent + verified code | confirmation code | consent recorded server-side, disabled providers refuse | on/off state |
Other merchant and institutional workflows were NOT re-audited against UWS-05 in this pass.
