# NEW-TDC-07 — Final release blocker register (by actor)

Production: NO-GO. A passing pipeline of any kind is not release approval.

## Owner must decide or authorize
1. OD-02 providers, regions, spend; OD-05 plans/pricing/licence enforcement; OD-06 payments/jurisdictions (payments excluded from MVP); OD-07 privacy, retention, support access; OD-08 release conditions and targets; formal ratification record of OD-01/03/04.
2. Authorize: staging deployment; remote migration of 0035–0036; email provider (domain, `send_email` binding, sender); any production activation.
3. Decide: mandatory MFA enforcement for owners/managers (policy + enrolment-only session); merchant SSO (deferred); capacity-group scheduling and mobile service (deferred, fail-closed); Worker-native build-out of the Python-only route families listed in NEW-TDC-05 §1 (or keep them out of scope).
4. Rotate the exposed staging credential (change password/revoke sessions on the staging account).

## External verification required
Real-device and WCAG accessibility review; native fr/ar translation review; independent penetration/security assessment; production-like load/soak; physical QR scanning; staging rollback drill; encrypted offsite backup design; legal review of policies.

## Engineering follow-ups (not blocking the authorized local scope)
Recovery-request timing is reduced, not proven constant-time; TOTP key rotation; live seed re-sealing; Python-only route families not Worker-native; merchant MFA not mandatory; unreviewed translations; ipt03e not run locally.

## Deliberately excluded
CircleCI/Azure acceptance (standby only); Supabase; Hetzner; live payments; Loyalty/Studio changes.
