"""Read-only aggregate checks over the current commerce schema, SQLite and PostgreSQL.

No identity, private destination, tracking key, payload or record ID is emitted.
Counts are integrity evidence, not a physical stock or payment attestation.
"""
import json
from .db import connect

SQL={
 'delivery_failure_history_missing': """SELECT COUNT(*) FROM pcom_delivery_failures x WHERE NOT EXISTS
 (SELECT 1 FROM pcom_fulfilment_events e WHERE e.business_id=x.business_id AND e.order_id=x.order_id AND e.revision=x.revision AND e.state='ready' AND e.actor_id=x.actor_id)""",
 'delivery_failure_alert_missing': """SELECT COUNT(*) FROM pcom_delivery_failures x WHERE NOT EXISTS
 (SELECT 1 FROM pcom_alerts a WHERE a.business_id=x.business_id AND a.subject_id=x.order_id AND a.kind='fulfilment' AND a.state='delivery_failed' AND a.source_key='delivery-failed:'||x.order_id||':'||CAST(x.revision AS TEXT))""",
 'capacity_member_scope_mismatch': """SELECT COUNT(*) FROM booking_capacity_members m JOIN booking_capacity_groups g ON g.business_id=m.business_id AND g.id=m.group_id JOIN booking_resources r ON r.business_id=m.business_id AND r.id=m.resource_id WHERE g.branch_id<>r.branch_id""",
 'capacity_group_size_invalid': """SELECT COUNT(*) FROM booking_capacity_groups g WHERE g.capacity>(SELECT COUNT(*) FROM booking_capacity_members m WHERE m.business_id=g.business_id AND m.group_id=g.id) OR (SELECT COUNT(*) FROM booking_capacity_members m WHERE m.business_id=g.business_id AND m.group_id=g.id)<2""",
 'conversion_request_state_invalid': """SELECT COUNT(*) FROM reservation_conversions v JOIN commercial_requests r ON r.business_id=v.business_id AND r.id=v.request_id WHERE v.order_id IS NOT NULL AND r.state<>'completed'""",
 'finance_refunds_exceed_receipts': """SELECT COUNT(*) FROM (SELECT business_id,order_id FROM order_finance_events GROUP BY business_id,order_id HAVING SUM(CASE WHEN event_kind='offline_refund' THEN amount_minor ELSE 0 END)>SUM(CASE WHEN event_kind='offline_receipt' THEN amount_minor ELSE 0 END)) q""",
}

def observe(c):
    findings={key:c.execute(sql).fetchone()[0] for key,sql in SQL.items()}
    findings['checkout_terms_mismatch']=0
    findings['checkout_receipts_exceed_due']=0
    rows=c.execute("""SELECT x.amount_minor,x.currency,x.mode,x.settings_revision,x.business_id,x.order_id,o.snapshot,
        COALESCE((SELECT SUM(f.amount_minor) FROM order_finance_events f WHERE f.business_id=x.business_id AND f.order_id=x.order_id AND f.event_kind='offline_receipt'),0) AS received
        FROM pcom_checkout_orders x JOIN commerce_orders o ON o.business_id=x.business_id AND o.id=x.order_id""")
    for r in rows:
        total=json.loads(r['snapshot'])['totals'][0]
        fee=c.execute('SELECT currency,amount_minor FROM pcom_delivery_fee_rules WHERE business_id=? AND revision<=? ORDER BY revision DESC LIMIT 1',(r['business_id'],r['settings_revision'])).fetchone()
        from .delivery_zones import agreement,revision_at
        z=agreement(c,r['business_id'],r['order_id']);zr=revision_at(c,r['business_id'],r['settings_revision'])
        if z:fee=z
        expected=fee['amount_minor'] if fee and r['mode']=='delivery' else 0
        if (z and (r['mode']!='delivery' or not zr or zr['revision']!=z['revision'])) or (r['mode']=='delivery' and zr and json.loads(zr['zones']) and not z):findings['checkout_terms_mismatch']+=1
        if r['currency']!=total['currency'] or r['amount_minor']!=total['amount_minor']+expected or ((z or expected) and fee['currency']!=r['currency']):
            findings['checkout_terms_mismatch']+=1
        if r['received']>r['amount_minor']:findings['checkout_receipts_exceed_due']+=1
    findings['allocation_event_mismatch']=0
    for r in c.execute('SELECT business_id,allocations FROM order_allocation_receipts'):
        for a in json.loads(r['allocations']):
            e=c.execute('SELECT quantity_delta,action FROM inventory_events WHERE business_id=? AND branch_id=? AND item_id=? AND seq=?',(r['business_id'],a['branch_id'],a['item_id'],a['event_seq'])).fetchone()
            if not e or e['quantity_delta']!=-a['quantity'] or e['action'] not in ('order_accept','consume'):findings['allocation_event_mismatch']+=1
    findings['converted_snapshot_mismatch']=0
    for r in c.execute('SELECT v.estimate,o.snapshot FROM reservation_conversions v JOIN commerce_orders o ON o.business_id=v.business_id AND o.id=v.order_id'):
        if json.loads(r['estimate'])!=json.loads(r['snapshot']):findings['converted_snapshot_mismatch']+=1
    findings['negotiated_price_allocation_mismatch']=0
    for r in c.execute('SELECT estimate FROM reservation_conversions'):
        est=json.loads(r['estimate'])
        if est.get('quotation',{}).get('pricing_basis')!='accepted_negotiated_offer':continue
        from .contracts import allocation_valid
        if not allocation_valid(est):findings['negotiated_price_allocation_mismatch']+=1
    findings['return_resolution_mismatch']=0
    for r in c.execute('SELECT x.business_id,x.order_id,x.evidence,o.state FROM order_return_resolutions x JOIN commerce_orders o ON o.business_id=x.business_id AND o.id=x.order_id'):
        ev=json.loads(r['evidence']);valid=r['state']=='cancelled'
        for a in ev['dispositions']:
            if a['restock']:
                row=c.execute('SELECT quantity_delta,action FROM inventory_events WHERE business_id=? AND branch_id=? AND item_id=? AND seq=?',(r['business_id'],a['branch_id'],a['item_id'],a['restock_seq'])).fetchone()
                valid=valid and bool(row and row['quantity_delta']==a['restock'] and row['action']=='order_cancel')
        if ev['refund_minor']:
            row=c.execute('SELECT amount_minor,event_kind,currency FROM order_finance_events WHERE business_id=? AND order_id=? AND id=?',(r['business_id'],r['order_id'],ev['refund_event_id'])).fetchone()
            valid=valid and bool(row and row['amount_minor']==ev['refund_minor'] and row['event_kind']=='offline_refund' and row['currency']==ev['currency'])
        if not valid:findings['return_resolution_mismatch']+=1
    return findings

def assess(config):
    if config.environment not in ('test','staging'):raise ValueError('Synthetic environment required')
    if config.environment=='staging':
        from .staging import checked_config
        checked_config(config.root)
    with connect(config.database) as c:
        c.execute('BEGIN')
        violations=observe(c)
    return {'scope':'synthetic_commerce_integrity','violation_counts':violations,'invariants_pass':not any(violations.values()),'production_ready':False}
