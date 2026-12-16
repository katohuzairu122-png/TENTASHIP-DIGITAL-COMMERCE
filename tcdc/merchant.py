"""Read-only, consistent merchant overview. Existing domain APIs own all writes."""
import re
from .db import connect
from .identity import Identity, Fault, now

ROUTE = re.compile(r'/api/v1/businesses/([a-f0-9]{32})/overview')

def overview(path, user, business):
    with connect(path) as c:
        c.execute('BEGIN')
        member = Identity.membership(c, business, user, ('owner', 'manager'))
        def count(sql, args=()):
            return c.execute(sql, (business, *args)).fetchone()[0]
        def states(table):
            # table names are internal constants only.
            return {r['state']: r['n'] for r in c.execute(f'SELECT state,COUNT(*) n FROM {table} WHERE business_id=? GROUP BY state',(business,))}
        t = now()
        stock = c.execute('''WITH balances AS (
            SELECT s.branch_id,s.item_id,s.threshold,s.on_hand-COALESCE((SELECT SUM(h.quantity)
            FROM inventory_reservations h WHERE h.business_id=s.business_id AND h.branch_id=s.branch_id
            AND h.item_id=s.item_id AND h.state='held' AND h.expires_at>?),0) available
            FROM inventory_stock s WHERE s.business_id=?)
            SELECT COUNT(*) tracked,COALESCE(SUM(CASE WHEN available<=threshold THEN 1 ELSE 0 END),0) low_stock FROM balances''',(t,business)).fetchone()
        orders=states('commerce_orders'); requests=states('commercial_requests')
        finance=[dict(r) for r in c.execute('''SELECT currency,event_kind,COUNT(*) event_count FROM order_finance_events
            WHERE business_id=? GROUP BY currency,event_kind ORDER BY currency,event_kind''',(business,))]
        return {'business_id':business,'name':c.execute('SELECT name FROM businesses WHERE id=?',(business,)).fetchone()[0],
            'role':member['role'],'generated_at':t,'catalogues':count('SELECT COUNT(*) FROM catalogues WHERE business_id=?'),
            'published_catalogues':count("SELECT COUNT(*) FROM catalogues WHERE business_id=? AND status='published'"),
            'branches':count('SELECT COUNT(*) FROM branches WHERE business_id=?'),
            'memberships':count('SELECT COUNT(*) FROM memberships WHERE business_id=?'),
            'inventory':dict(stock),'orders':orders,'requests':requests,'finance_event_counts':finance,
            'attention':{'new_orders':orders.get('submitted',0),'new_requests':requests.get('submitted',0),'low_stock':stock['low_stock']},
            'notification_mode':'manual_refresh_only','live_payments':False}

def dispatch(cfg,e,path,method):
    m=ROUTE.fullmatch(path)
    if not m:return None
    if method!='GET':return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','GET')]
    try:
        auth=e.get('HTTP_AUTHORIZATION',''); user=Identity(cfg.database).authenticate(auth[7:] if auth.startswith('Bearer ') else None)['id']
        return '200 OK',overview(cfg.database,user,m[1]),[]
    except Fault as ex:
        return f'{ex.status} '+{401:'Unauthorized',403:'Forbidden',404:'Not Found'}[ex.status],{'error':ex.code},[]
