# NEW-TDC-07 — Final release blocker register (by actor)

Production: NO-GO. A passing pipeline of any kind is not release approval.

## Owner must decide or authorize
1. OD-02 providers, regions, spend; OD-05 plans/pricing/licence enforcement; OD-06 payments/jurisdictions (payments excluded from MVP); OD-07 privacy, retention, support access; OD-08 release conditions and targets; formal ratification record of OD-01/03/04.
2. Authorize: staging deployment; remote migration of 0035–0039; email provider (domain, `send_email` binding, sender); any production activation.
3. Decide: mandatory MFA enforcement for owners/managers (policy + enrolment-only session); merchant SSO (deferred); capacity-group scheduling and mobile service (deferred, fail-closed); Worker-native build-out of excluded route families (see R01 route audit) and R02 gaps (merchant–customer thread, personal-storefront quote conversion; see NEW-TDC-07-R02 doc)DC-05 §1 (or keep them out of scope).
4. Rotate the exposed staging credential (change password/revoke sessions on the staging account).

## External verification required
Real-device and WCAG accessibility review; native fr/ar translation review; independent penetration/security assessment; production-like load/soak; physical QR scanning; staging rollback drill; encrypted offsite backup design; legal review of policies.

## Engineering follow-ups (not blocking the authorized local scope)
Recovery-request timing is reduced, not proven constant-time; live execution of key rotation/re-sealing (library and runbook only; installer binding update needs Owner authorization); 16 Python-only route families individually justified in `NEW-TDC-07-R01-ROUTE-AUDIT.md`; mandatory owner/manager MFA is implemented (0037) but unproven on staging and cannot protect a Worker rolled back past 0037 for not-yet-enrolled owners; unreviewed translations; ipt03e not run locally.

## Deliberately excluded
CircleCI/Azure acceptance (standby only); Supabase; Hetzner; live payments; Loyalty/Studio changes.

## NEW-TDC-R04 additions (WhatsApp, Maps, delivery location)
- Owner: decide retention for stored delivery coordinates and merchant contact data (OD-07); approve public display of merchant WhatsApp/address; decide whether a WhatsApp Business API or Maps API (paid) is ever wanted (not authorized).
- External verification: real-device geolocation and WhatsApp/Maps hand-off on iOS and Android; accessibility review of the new dialogs; native fr/ar review of the new merchant strings; customer-side localization.
- Engineering follow-ups: customer cannot edit a shared delivery location (merchant contact only); no distance-based eligibility; no WhatsApp delivery evidence by design.
- Remote migration scope is now 0035–0039; Worker must not be rolled back past 0036 while MFA factors exist.
- Staging package and migration plan: `docs/NEW-TDC-R04-STAGING-PREPARATION.md` (prepared, not executed). Staging ledger recorded at 33 receipts; receipts for 0034 onward unverified in the repository.
