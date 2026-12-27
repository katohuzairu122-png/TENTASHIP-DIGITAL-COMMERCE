// TCDC-FINAL-R01A: SQL fragments (no imports, no I/O). An enrolled personal-commerce profile needs an explicit entitlement:
// an operator tier above 'display', or an active free-onboarding grant under a still-enabled policy. Legacy tenants without a profile keep local compatibility.
const enrolled=b=>"EXISTS(SELECT 1 FROM pcom_profiles fp WHERE fp.business_id="+b+")";
const tier=b=>"EXISTS(SELECT 1 FROM pcom_entitlements fe WHERE fe.business_id="+b+" AND fe.tier<>'display')";
const free=(b,col)=>"EXISTS(SELECT 1 FROM free_onboarding_grants fg JOIN free_onboarding_policy fo ON fo.id=1 AND fo.enabled=1 WHERE fg.business_id="+b+" AND fo.${c}=1)".replaceAll('${c}',col);
export const FREE_ORDERS=b=>"(NOT "+enrolled(b)+" OR "+tier(b)+" OR "+free(b,'orders')+")";
export const FREE_REQUESTS=b=>"(NOT "+enrolled(b)+" OR "+tier(b)+" OR "+free(b,'requests')+")";
// Listing allowance for a new catalogue entry: operator tier limit first, then the free grant (the grant is the eligibility marker; TCDC-PRODUCTION-FINAL-R02: the Owner removed any fixed per-business listing limit, so a free grant has no per-business count cap and the platform-wide capacity ceiling (capacity-d1.mjs) governs; the policy listing_limit field is retained but no longer enforced), else zero for enrolled profiles.
export const LISTING_LIMIT=b=>"COALESCE((SELECT CASE tier WHEN 'display' THEN 10 WHEN 'personal' THEN 50 ELSE 200 END FROM pcom_entitlements WHERE business_id="+b+"),(SELECT 1000000000 FROM free_onboarding_grants fg JOIN free_onboarding_policy fo ON fo.id=1 AND fo.enabled=1 WHERE fg.business_id="+b+"),CASE WHEN "+enrolled(b)+" THEN 0 ELSE 100000 END)";
