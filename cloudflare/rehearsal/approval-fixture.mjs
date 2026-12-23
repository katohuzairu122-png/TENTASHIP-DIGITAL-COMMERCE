// Test-only: records a COMPLETED publication review (first business + first menu + current category) for a synthetic business,
// standing in for the review console. Production paths never do this; only reviews or reconciliation create approvals.
export const APPROVE_SQL="INSERT INTO publication_approvals SELECT business_id,1,1,1,activity,unixepoch() FROM pcom_profiles WHERE business_id=? ON CONFLICT(business_id) DO UPDATE SET business_approved=1,menu_gate=1,menu_approved=1,approved_activity=excluded.approved_activity,updated_at=excluded.updated_at";
export const approve=(db,business)=>db.prepare(APPROVE_SQL).bind(business).run();
export const approveStatement=(db,business)=>db.prepare(APPROVE_SQL).bind(business);
