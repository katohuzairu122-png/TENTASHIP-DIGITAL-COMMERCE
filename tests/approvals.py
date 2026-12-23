"""Test-only: records a COMPLETED publication review (first business + first menu + current category) for a synthetic business,
standing in for the review console. Production paths never do this; only reviews or the 0041 reconciliation create approvals."""
import time
from tcdc.identity import write
def approve(database,business):
    with write(database) as c:
        c.execute("INSERT INTO publication_approvals SELECT business_id,1,1,1,activity,CAST(? AS INTEGER) FROM pcom_profiles WHERE business_id=? ON CONFLICT(business_id) DO UPDATE SET business_approved=1,menu_gate=1,menu_approved=1,approved_activity=excluded.approved_activity",(int(time.time()),business))
