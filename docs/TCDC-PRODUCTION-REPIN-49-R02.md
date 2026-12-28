# TCDC — production re-pin preparation / R02 acceptance evidence (2026-12-28)

**Source-only draft. Production NO-GO.** No Cloudflare writes, migration, backup export, deployment, secret rotation, variable change, or gate pass was performed by this operation.

## Live evidence reviewed (read-only)

- Staging source: `0fbf963ccc0ebab8c1d49834cd4cb6d154fe3995`; pinned bundle `252f77aaa7a8734ac7b471e2db9a5fe97b2bfcd87a7eca32bbab22b43b602917`, 33 served assets. Hosted push workflows: 8 successful, including packaging and browser acceptance. Protected staging [verify-only](https://github.com/katohuzairu122-png/TENTASHIP-DIGITAL-COMMERCE/actions/runs/52352934322) and [deploy](https://github.com/katohuzairu122-png/TENTASHIP-DIGITAL-COMMERCE/actions/runs/52353911999) succeeded.
- Staging live version `398460bb-2966-46cb-89ef-b0b6bb74e6ad` at 100%; annotated dashboard update of the staging allow-list secret. Script hash and non-secret binding identities match the pipeline version `a59b06bf-caf3-4b6e-8fdf-a6692097dd2f`. Staging Access policy remains restricted to named emails.
- Staging ledger: 49 receipts; hashes for 0044–0049 match the staging pins; foreign-key check empty. Seven commercial profiles and three confirmed merchant MFA factors were recorded during acceptance.
- One newly registered synthetic merchant: account created → verification request accepted by Resend (after two earlier blocked-recipient outcomes) → email verified via single-use link → MFA enrolled → private first business created → password reset → subsequent MFA login. Owner confirmed the registration UI requested personal details first and performed verification and MFA before business setup. Gmail search confirmed matching reset messages without inspecting or recording any reset token. New-account ID and email omitted; the business remained accessible after recovery.
- Remaining live cases: other-browser sign-in/resume, second business, duplicate registration; full 25-case R02 run sheet and physical-device/accessibility sign-off remain incomplete. Do not convert a synthetic test or read-only database observation into a live-device pass.
- Production baseline: Worker `tentaship-commerce-production`, custom domain `tentaship.uk`, `public-production-v1`, 100% on dashboard version `2b047dfa-7d9c-4793-8b00-95aa55caf6e8`. D1 has **46** receipts ending at 0046, one user/business/profile/membership and one merchant MFA factor; FK check empty. The production Worker has the Resend secret **name**, not proof of its value, independent key, verified delivery, or enabled runtime. No production data was changed.

## Prepared source

Production now validates the exact ordered 0001–0049 package and pinned bundle, the source archive and three missing migration hashes. The migration loop accepts 46, 47, 48 or 49 only, verifies an exact prefix and identical hashes, requires a verified backup even if all receipts already exist, skips only recorded migrations, checks version drift before each write and requires all 41 named objects from 0047–0049 plus authoritative capacity counts and a clean FK check. The shared backup verifier checks the **exact preflight production count** and preserved account counts; existing staging invocation is unchanged. Post-deploy version convergence is bounded (no automatic redeploy). Public production verify/deploy preparation refuses an unset or false Resend enable flag and retains the existing Worker-secret check.

Security correction: previously, an invalid Resend configuration fell back to a disabled mailer that also disabled the verification requirement. The Worker now continues to require verification in public production or any configured Resend runtime, even when delivery is unavailable. Synthetic/local behavior stays unchanged. This is a Worker change and **must be staged and accepted before any production pin**.

## Pins and mandatory release gates

- The migration SHA-256 values in production RELEASE.pin are filled from identical staged bytes. SOURCE_COMMIT, BUNDLE_SHA256 and ASSET_COUNT remain UNSET intentionally. The older R02 bundle above is historical evidence, not the release candidate for this security change.
- After this PR is reviewed and merged, build the exact merged source through hosted release-package CI. Open a pins-only staging PR from its immutable source commit, run protected staging verify/deploy, repeat the registration/recovery/negative provider tests and validate the new live version. Only then open a pins-only production PR with that **same accepted source commit, bundle SHA-256 and asset count**. Never use the pins commit as the source, nor release main changes not accepted on staging.
- The Owner expressly approved replacing the obsolete Access-unchanged gate with the stronger `public_or_restricted_runtime_security_verified` gate. The staging migration gate was expanded from 0047 to 0047–0049; its former evidence must not suffice. The required gate allowlist remains ten exact keys. All ten remain open.

| Gate | Evidence required before pass |
|---|---|
| CI green on pinned commit | All required hosted checks green on the exact new pin; current R02 CI is not evidence for this new change. |
| Owner release approval | Explicit separate approval of the precise staged source/bundle and production deploy. Preparation approval is not deployment approval. |
| Staging migrations 0047–0049 accepted | 49 exact receipts, clean FK, protected data preservation, current Worker identity, full live acceptance and a new regression check that absent/misconfigured Resend never bypasses mandatory email verification. |
| Backup | Protected production verify-only run with fresh verified backup, exact counts and checksum, prior to deploy. Deploy re-verifies backup before any migration. |
| Credential rotation | Owner confirms exposed credentials/recovery codes and old deployment credentials rotated and revoked appropriately; distinct verified Resend key per environment. Never expose values. |
| Runtime security | Public: anonymous browsing only; verified email + MFA before merchant setup; protected API denies anonymous/cross-tenant actions; named-MFA owner/admin scope, publication approvals and CSRF/cross-origin mutation refusal. Restricted mode: preserve approved Access boundary in addition to application controls. Evidence from staged production-equivalent fixture and live post-deploy public probes. Do not claim a live production test before deployment; document pre-deploy evidence and require post-deploy confirmation. |
| Real-device and accessibility | Owner physical device flow and accessibility acceptance; no synthetic browser-only substitution. |
| Legal/privacy | Owner approval of applicable live terms, privacy and consent text. |
| Support email | Verified monitored support route/address and test receipt; transactional Resend sender alone is not proof. |
| Free-tier usage | Review current Cloudflare Workers/D1/R2 and Resend quotas and actual usage; keep $0 budget and launch capacity protections. |

## Next release sequence

1. Hosted CI + review/merge of this draft. Complete remaining live staging items on the test account.
2. Staging-only pins, verify/deploy, fresh acceptance including the fail-closed provider regression.
3. Production pins-only PR (same accepted source), create separate verified production Resend configuration in the protected production Environment and existing production Worker; enable `TCDC_RESEND_EMAIL_ENABLED=true` **only as an Environment variable**, never Git secret/key input. Verify-only to produce backup and preflight evidence.
4. Record evidence for all ten gates; obtain explicit owner release approval; preserve protected Environment reviewers, branch restrictions and typed confirmation. Do not set `PRODUCTION_DEPLOY_ENABLED` or run deploy until all pass.
5. Production deploy applies only missing 0047–0049 with backup and drift checks; verify the published public site, old account, real email / MFA and protected APIs. Forward-fix only; no replay or restoration without owner authorization.

Production, DNS, other Tentaship products, and INFINICUS infrastructure remain unchanged.
