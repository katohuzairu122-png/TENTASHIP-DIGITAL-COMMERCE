"""Read-only, aggregate local pilot integrity assessment; cannot grant release authority."""
import argparse,json,sqlite3
from contextlib import closing
from pathlib import Path
from .staging import checked_config
from .release_gate import disposition

# These are invariant checks, not a measure of legal or operational eligibility.
CHECKS={
 'foreign_key_violations': 'SELECT COUNT(*) FROM pragma_foreign_key_check',
 'publication_without_eligibility': "SELECT COUNT(*) FROM catalogues k JOIN pcom_profiles p ON p.business_id=k.business_id WHERE k.status='published' AND p.publication=0",
 'publication_snapshot_missing': "SELECT COUNT(*) FROM catalogues k WHERE k.status='published' AND NOT EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=k.business_id AND v.catalogue_id=k.id AND v.version=k.public_version)",
 'storefront_alias_mismatch': 'SELECT COUNT(*) FROM pcom_storefronts s WHERE NOT EXISTS(SELECT 1 FROM pcom_storefront_aliases a WHERE a.alias=s.current_alias AND a.business_id=s.business_id)',
 'onboarded_default_location_missing': 'SELECT COUNT(*) FROM pcom_profile_creations p WHERE NOT EXISTS(SELECT 1 FROM pcom_locations l WHERE l.business_id=p.business_id AND l.is_default=1)',
 'profile_history_revision_mismatch': 'SELECT COUNT(*) FROM pcom_profiles p WHERE p.revision<>COALESCE((SELECT MAX(e.revision) FROM pcom_profile_events e WHERE e.business_id=p.business_id),0)',
 'entitlement_history_revision_mismatch': 'SELECT COUNT(*) FROM pcom_entitlements p WHERE p.revision<>COALESCE((SELECT MAX(e.revision) FROM pcom_entitlement_events e WHERE e.business_id=p.business_id),0)',
 'checkout_fulfilment_missing': 'SELECT COUNT(*) FROM pcom_checkout_orders o WHERE NOT EXISTS(SELECT 1 FROM pcom_fulfilment_progress f WHERE f.business_id=o.business_id AND f.order_id=o.order_id)',
 'fulfilled_without_completed_handover': "SELECT COUNT(*) FROM pcom_fulfilment_progress f JOIN commerce_orders o ON o.business_id=f.business_id AND o.id=f.order_id WHERE o.state='fulfilled' AND f.state<>'completed'",
 'fulfilment_history_revision_mismatch': 'SELECT COUNT(*) FROM pcom_fulfilment_progress f WHERE f.revision<>COALESCE((SELECT MAX(e.revision) FROM pcom_fulfilment_events e WHERE e.business_id=f.business_id AND e.order_id=f.order_id),0)',
 'orphan_order_alerts': "SELECT COUNT(*) FROM pcom_alerts a WHERE a.kind IN ('order','fulfilment') AND NOT EXISTS(SELECT 1 FROM commerce_orders o WHERE o.business_id=a.business_id AND o.id=a.subject_id)",
 'orphan_request_alerts': "SELECT COUNT(*) FROM pcom_alerts a WHERE a.kind IN ('request','reminder') AND NOT EXISTS(SELECT 1 FROM commercial_requests r WHERE r.business_id=a.business_id AND r.id=a.subject_id)",
 'overlapping_confirmed_service_allocations': "SELECT COUNT(*) FROM pcom_service_allocations a JOIN pcom_service_allocations b ON a.business_id=b.business_id AND a.resource_id=b.resource_id AND a.request_id<b.request_id AND a.occupied_from<b.occupied_until AND b.occupied_from<a.occupied_until JOIN commercial_requests x ON x.id=a.request_id AND x.business_id=a.business_id JOIN commercial_requests y ON y.id=b.request_id AND y.business_id=b.business_id WHERE x.state='confirmed' AND y.state='confirmed'",
 'overlapping_serving_walkins': "SELECT COUNT(*) FROM pcom_walkins a JOIN pcom_walkins b ON a.business_id=b.business_id AND a.resource_id=b.resource_id AND a.seq<b.seq AND a.occupied_from<b.occupied_until AND b.occupied_from<a.occupied_until WHERE a.state='serving' AND b.state='serving'",
 'walkin_booking_overlap': "SELECT COUNT(*) FROM pcom_walkins w JOIN pcom_service_allocations a ON a.business_id=w.business_id AND a.resource_id=w.resource_id AND w.occupied_from<a.occupied_until AND a.occupied_from<w.occupied_until JOIN commercial_requests r ON r.id=a.request_id AND r.business_id=a.business_id WHERE w.state='serving' AND r.state='confirmed'",
}

def assess(workspace):
    cfg=checked_config(workspace)
    with closing(sqlite3.connect(cfg.database.as_uri()+'?mode=ro',uri=True,timeout=5)) as c:
        c.execute('BEGIN')
        integrity=c.execute('PRAGMA quick_check').fetchall()==[('ok',)]
        findings={k:c.execute(q).fetchone()[0] for k,q in CHECKS.items()}
        from .commerce_integrity import observe
        c.row_factory=sqlite3.Row
        findings.update(observe(c))
        c.row_factory=None
        counts={k:c.execute('SELECT COUNT(*) FROM '+table).fetchone()[0] for k,table in [('profiles','pcom_profiles'),('storefronts','pcom_storefronts'),('checkouts','pcom_checkout_orders'),('service_allocations','pcom_service_allocations'),('alerts','pcom_alerts')]}
        regions=dict(c.execute("SELECT CASE WHEN country='UG' THEN 'UG' ELSE 'other' END AS region,COUNT(*) FROM pcom_profiles GROUP BY region"))
    # A pristine workspace must not be interpreted as workflow evidence.
    coverage=all(counts[k]>0 for k in ('profiles','storefronts','checkouts','service_allocations','alerts')) and regions.get('UG',0)>0
    return {'scope':'local_synthetic_only','candidate':'0.38.0','integrity_check_pass':integrity,'violation_counts':findings,'aggregate_counts':counts,'region_counts':regions,'invariants_pass':integrity and not any(findings.values()),'minimum_record_coverage':coverage,'pilot_certified':False,'production_ready':False,'release':disposition(cfg)}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('workspace',type=Path);a=p.parse_args()
    try:r=assess(a.workspace)
    except (ValueError,OSError,sqlite3.Error) as e:p.exit(2,'Local acceptance blocked: '+str(e)+'\n')
    print(json.dumps(r,indent=2));return 0 if r['invariants_pass'] and r['minimum_record_coverage'] else 1
if __name__=='__main__':raise SystemExit(main())
