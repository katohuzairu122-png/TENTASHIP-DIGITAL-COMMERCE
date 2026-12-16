"""Tenant-scoped retrospective analytics; no inferred conversion or verified settlement."""
import re
from datetime import datetime, timezone, timedelta
from urllib.parse import parse_qs
from .db import connect
from .identity import Identity, Fault, now

ROUTE = re.compile(r'/api/v1/businesses/([a-f0-9]{32})/analytics')
PERIODS = (7, 30, 90)

def report(path, user, business, days=30):
    if type(days) is not int or days not in PERIODS:
        raise Fault(400, 'invalid_analytics_period')
    t = now()
    today = datetime.fromtimestamp(t, timezone.utc).date()
    first = today - timedelta(days=days-1)
    start = int(datetime.combine(first, datetime.min.time(), timezone.utc).timestamp())
    # Inclusive current second; excludes future events from time-based metrics.
    end = t+1
    with connect(path) as c:
        c.execute('BEGIN')
        Identity.membership(c, business, user, ('owner','manager'))
        def rows(sql, args):
            return [dict(r) for r in c.execute(sql, args)]
        qr = rows('''SELECT day,SUM(scans) requests FROM qr_daily_scans
            WHERE business_id=? AND day>=? AND day<=? GROUP BY day ORDER BY day''',(business,first.isoformat(),today.isoformat()))
        qmap = {r['day']:r['requests'] for r in qr}
        series = [{'day':(first+timedelta(days=i)).isoformat(),'requests':qmap.get((first+timedelta(days=i)).isoformat(),0)} for i in range(days)]
        destinations = rows('''SELECT q.id,q.kind,q.label,q.status,SUM(s.scans) requests
            FROM qr_daily_scans s JOIN qr_destinations q ON q.business_id=s.business_id AND q.id=s.qr_id
            WHERE s.business_id=? AND s.day>=? AND s.day<=? GROUP BY q.id ORDER BY requests DESC,q.id LIMIT 50''',(business,first.isoformat(),today.isoformat()))
        cohort = rows('''SELECT state,COUNT(*) count FROM commerce_orders
            WHERE business_id=? AND created_at>=? AND created_at<? GROUP BY state ORDER BY state''',(business,start,end))
        counts = {r['state']:r['count'] for r in cohort}
        submitted = sum(counts.values()); progressed = sum(counts.get(s,0) for s in ('accepted','in_progress','ready','fulfilled'))
        # Historical names and prices from immutable order snapshots, not current catalogue data.
        def products(fulfilled):
            if getattr(c,'dialect',None)=='postgresql':
                source = ("FROM commerce_order_events ev JOIN commerce_orders o ON ev.business_id=o.business_id AND ev.order_id=o.id CROSS JOIN LATERAL json_array_elements(o.snapshot::json->'lines') l(value) WHERE ev.business_id=? AND ev.state='fulfilled' AND ev.created_at>=? AND ev.created_at<?" if fulfilled else "FROM commerce_orders o CROSS JOIN LATERAL json_array_elements(o.snapshot::json->'lines') l(value) WHERE o.business_id=? AND o.created_at>=? AND o.created_at<?")
                return rows("SELECT l.value->>'entry_id' entry_id,l.value->>'name' name,SUM((l.value->>'quantity')::bigint) units,COUNT(DISTINCT o.id) orders "+source+" GROUP BY 1,2 ORDER BY units DESC,entry_id,name LIMIT 50",(business,start,end))
            source = ('''FROM commerce_order_events ev JOIN commerce_orders o ON ev.business_id=o.business_id AND ev.order_id=o.id
                          JOIN json_each(o.snapshot,'$.lines') l WHERE ev.business_id=? AND ev.state='fulfilled' AND ev.created_at>=? AND ev.created_at<?'''
                      if fulfilled else '''FROM commerce_orders o JOIN json_each(o.snapshot,'$.lines') l WHERE o.business_id=? AND o.created_at>=? AND o.created_at<?''')
            return rows('''SELECT json_extract(l.value,'$.entry_id') entry_id,json_extract(l.value,'$.name') name,
                SUM(json_extract(l.value,'$.quantity')) units,COUNT(DISTINCT o.id) orders '''+source+'''
                GROUP BY entry_id,name ORDER BY units DESC,entry_id,name LIMIT 50''',(business,start,end))
        if getattr(c,'dialect',None)=='postgresql':
            fulfilled_values=rows("""SELECT v.value->>'currency' currency,SUM((v.value->>'amount_minor')::bigint) subtotal_minor,COUNT(DISTINCT o.id) orders
                FROM commerce_order_events ev JOIN commerce_orders o ON ev.business_id=o.business_id AND ev.order_id=o.id
                CROSS JOIN LATERAL json_array_elements(o.snapshot::json->'totals') v(value) WHERE ev.business_id=? AND ev.state='fulfilled' AND ev.created_at>=? AND ev.created_at<?
                GROUP BY 1 ORDER BY currency""",(business,start,end))
        else: fulfilled_values=rows('''SELECT json_extract(v.value,'$.currency') currency,
            SUM(json_extract(v.value,'$.amount_minor')) subtotal_minor,COUNT(DISTINCT o.id) orders
            FROM commerce_order_events ev JOIN commerce_orders o ON ev.business_id=o.business_id AND ev.order_id=o.id
            JOIN json_each(o.snapshot,'$.totals') v WHERE ev.business_id=? AND ev.state='fulfilled' AND ev.created_at>=? AND ev.created_at<?
            GROUP BY currency ORDER BY currency''',(business,start,end))
        finance=rows('''SELECT currency,SUM(CASE WHEN event_kind='offline_receipt' THEN amount_minor ELSE 0 END) declared_receipts_minor,
            SUM(CASE WHEN event_kind='offline_refund' THEN amount_minor ELSE 0 END) declared_refunds_minor
            FROM order_finance_events WHERE business_id=? AND created_at>=? AND created_at<? GROUP BY currency ORDER BY currency''',(business,start,end))
        for f in finance:f['net_declared_minor']=f['declared_receipts_minor']-f['declared_refunds_minor']
        # Current inventory is not a historical balance; use active holds at generation time.
        stock_cte='''WITH balances AS (SELECT s.branch_id,s.item_id,s.on_hand,s.threshold,
            COALESCE((SELECT SUM(h.quantity) FROM inventory_reservations h WHERE h.business_id=s.business_id AND h.branch_id=s.branch_id
            AND h.item_id=s.item_id AND h.state='held' AND h.expires_at>?),0) held
            FROM inventory_stock s WHERE s.business_id=?) '''
        stock=rows(stock_cte+'''SELECT COUNT(*) tracked,COALESCE(SUM(CASE WHEN on_hand-held<=threshold THEN 1 ELSE 0 END),0) low_stock,
            COALESCE(SUM(CASE WHEN on_hand-held<=0 THEN 1 ELSE 0 END),0) out_of_stock FROM balances''',(t,business))[0]
        low=rows(stock_cte+'''SELECT b.branch_id,b.item_id,e.name,i.variant_key,b.on_hand,b.held,b.on_hand-b.held available,b.threshold
            FROM balances b JOIN inventory_items i ON i.business_id=? AND i.id=b.item_id
            JOIN catalogue_entries e ON e.business_id=i.business_id AND e.catalogue_id=i.catalogue_id AND e.id=i.entry_id
            WHERE b.on_hand-b.held<=b.threshold ORDER BY available,b.branch_id,b.item_id LIMIT 50''',(t,business,business))
        demand=products(False); sold=products(True)
        insights=[]
        if stock['low_stock']:
            insights.append({'rule':'low_stock_review','evidence':{'records':stock['low_stock']},'recommendation':'Review low-stock records and current holds before replenishment.'})
        if counts.get('submitted',0):
            insights.append({'rule':'pending_order_review','evidence':{'orders':counts['submitted']},'recommendation':'Review outstanding requests in the selected submission cohort.'})
        if demand:
            insights.append({'rule':'requested_item_review','evidence':{'entry_id':demand[0]['entry_id'],'units':demand[0]['units']},'recommendation':'Review the most requested item and compare with fulfilled units; requests alone do not prove sales.'})
        if not submitted and sum(qmap.values()):
            insights.append({'rule':'qr_journey_review','evidence':{'qr_requests':sum(qmap.values()),'submitted_orders':0},'recommendation':'Check catalogue and ordering configuration; QR requests are not unique visitors or attributable conversions.'})
        return {'business_id':business,'period':{'days':days,'start_day_utc':first.isoformat(),'end_day_utc':today.isoformat(),'generated_at':t,'current_day_partial':True},
                'qr':{'requests':sum(qmap.values()),'daily':series,'top_destinations':destinations,'unique_visitors':None},
                'order_cohort':{'submitted_orders':submitted,'current_states':counts,'progressed_orders':progressed,'progressed_share_basis_points':progressed*10000//submitted if submitted else None},
                'products':{'top_requested':demand,'top_fulfilled':sold,'ranking_limit':50},
                'fulfilled_order_values':fulfilled_values,'offline_finance':finance,'inventory_now':stock|{'low_stock_records':low,'record_limit':50},
                'recommendations':insights,'recommendation_mode':'deterministic_rules','ai_provider_enabled':False,'visitor_conversion_rate':None,'verified_revenue':None}

def dispatch(cfg,e,path,method):
    m=ROUTE.fullmatch(path)
    if not m:return None
    if method!='GET':return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','GET')]
    try:
        auth=e.get('HTTP_AUTHORIZATION','');user=Identity(cfg.database).authenticate(auth[7:] if auth.startswith('Bearer ') else None)['id']
        raw=e.get('QUERY_STRING','')
        if len(raw)>64:raise Fault(400,'invalid_analytics_period')
        params=parse_qs(raw,keep_blank_values=True)
        if params and (set(params)!={'days'} or params['days'] not in [['7'],['30'],['90']]):raise Fault(400,'invalid_analytics_period')
        return '200 OK',report(cfg.database,user,m[1],int(params.get('days',['30'])[0])),[]
    except Fault as ex:
        return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found'}[ex.status],{'error':ex.code},[]
