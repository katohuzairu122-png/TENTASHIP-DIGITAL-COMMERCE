"""Run against a disposable PostgreSQL 16 CI service, using only synthetic data."""
from concurrent.futures import ThreadPoolExecutor
import json
import sqlite3
from psycopg import errors
from tcdc.pg_rehearsal import connect, initialize, transaction, migrate_in_transaction, create_schema, copy_synthetic
from pcom_b07_smoke import run


def expect_error(fn, error):
    try:fn()
    except error:return
    raise AssertionError('Expected database denial: '+error.__name__)


def verify_fresh():
    with connect() as c:
        assert initialize(c,'tcdc_ipt02_fresh')==44
        with transaction(c,'tcdc_ipt02_fresh',write=True):
            assert migrate_in_transaction(c)==44
            assert c.execute('SELECT count(*) FROM schema_migrations').fetchone()[0]==44
            assert c.execute("SELECT count(*) FROM pg_tables WHERE schemaname=current_schema() AND tablename<>'schema_migrations'").fetchone()[0]==123
            assert c.execute("SELECT count(*) FROM information_schema.triggers WHERE trigger_schema=current_schema()").fetchone()[0]==120
            assert c.execute("SELECT json_valid('bad'),json_valid('{\"x\":1}'),tcdc_nocase('ABCÉ')").fetchone()==(False,True,'abcÉ')
        def fail():
            with c.transaction():
                create_schema(c,'tcdc_ipt02_rollback')
                migrate_in_transaction(c)
                c.execute('SELECT * FROM missing_table')
        expect_error(fail,errors.UndefinedTable)
        assert not c.execute("SELECT 1 FROM pg_namespace WHERE nspname='tcdc_ipt02_rollback'").fetchone()
    print('PASS PostgreSQL 44 migrations, 123 domain tables, 120 triggers, replay and atomic failure rollback',flush=True)


def transfer(cfg,order_id,order_secret,request_id,request_secret):
    with sqlite3.connect(cfg.database) as source,connect() as c:
        source.execute('PRAGMA query_only=ON');source.execute('BEGIN')
        result=copy_synthetic(c,source)
        assert result['tables']==123 and result['counts']['pcom_alerts']>=1 and result['counts']['pcom_checkout_orders']>=1 and result['counts']['pcom_service_allocations']>=1
        from tcdc.pg_runtime import PgTestConfig
        from tcdc.orders import Orders
        from tcdc.requests import Requests
        from tcdc.finance import Finance
        copied=PgTestConfig('test',cfg.root,schema='tcdc_ipt02_copy')
        assert Orders(copied).guest(order_id,order_secret)['state']=='fulfilled'
        assert Requests(copied).guest(request_id,request_secret)['state']=='confirmed'
        assert Finance(copied).guest(order_id,order_secret)['declared_received_minor']==90000
        print('PASS migrated application tracking and finance continuity',flush=True)
        with transaction(c,'tcdc_ipt02_copy'):
            business,order=c.execute('SELECT business_id,id FROM commerce_orders LIMIT 1').fetchone()
            before=c.execute('SELECT count(*) FROM pcom_alerts').fetchone()[0]
            seq=c.execute('SELECT max(seq) FROM commerce_order_events').fetchone()[0]
            stock=c.execute('SELECT business_id,branch_id,item_id FROM inventory_stock LIMIT 1').fetchone()
            owner=c.execute('SELECT id FROM users LIMIT 1').fetchone()[0]
        def mutate(sql,args=()):
            with transaction(c,'tcdc_ipt02_copy',write=True):return c.execute(sql,args).fetchone() if 'RETURNING' in sql else c.execute(sql,args)
        expect_error(lambda:mutate('DELETE FROM commerce_order_events'),errors.CheckViolation)
        expect_error(lambda:mutate('UPDATE product_details SET details=%s',('invalid-json',)),errors.CheckViolation)
        expect_error(lambda:mutate('INSERT INTO memberships VALUES (%s,%s,%s,NULL)',('unknown-business',owner,'owner')),errors.ForeignKeyViolation)
        assert mutate('INSERT INTO commerce_order_events(business_id,order_id,actor_id,state,created_at) VALUES (%s,%s,NULL,%s,1) RETURNING seq',(business,order,'synthetic_probe'))[0]>seq
        with transaction(c,'tcdc_ipt02_copy'):
            assert c.execute('SELECT count(*) FROM pcom_alerts').fetchone()[0]==before+1
        # Deliberately compete for a single stock unit using the prototype global lock.
        mutate('UPDATE inventory_stock SET on_hand=1 WHERE business_id=%s AND branch_id=%s AND item_id=%s',stock)
        def allocate(_):
            with connect() as other,transaction(other,'tcdc_ipt02_copy',write=True):
                balance=other.execute('SELECT on_hand FROM inventory_stock WHERE business_id=%s AND branch_id=%s AND item_id=%s',stock).fetchone()[0]
                if balance<1:return False
                other.execute('UPDATE inventory_stock SET on_hand=on_hand-1 WHERE business_id=%s AND branch_id=%s AND item_id=%s',stock)
                return True
        with ThreadPoolExecutor(max_workers=2) as pool:assert sorted(pool.map(allocate,range(2)))==[False,True]
        with transaction(c,'tcdc_ipt02_copy'):
            assert c.execute('SELECT on_hand FROM inventory_stock WHERE business_id=%s AND branch_id=%s AND item_id=%s',stock).fetchone()[0]==0
        print('PASS PostgreSQL row-exact synthetic transfer',json.dumps({'tables':result['tables'],'rows':result['rows']},sort_keys=True),flush=True)
        print('PASS immutable history, malformed JSON, tenant FK, sequence continuation, notification trigger, competing writer lock',flush=True)

if __name__=='__main__':
    verify_fresh();run(transfer)
