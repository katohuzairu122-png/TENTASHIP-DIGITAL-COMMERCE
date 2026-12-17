"""Run all PCOM HTTP journeys, then inspect a disposable synthetic staging copy."""
import json,sqlite3,tempfile
from contextlib import closing
from pathlib import Path
from tcdc.db import connect,restore_quarantined
from tcdc.backup import snapshot,rehearse,sha
from tcdc.config import Config
from tcdc.orders import Orders
from tcdc.requests import Requests
from tcdc.finance import Finance
from tcdc.pcom_operations import Operations
from tcdc.pcom_checkout import Checkout
from tcdc.identity import Fault
from tcdc.app import create_app
from tcdc.staging import initialize
from tcdc.pcom_acceptance import assess
from pcom_b07_smoke import run

def final_assessment(cfg,order_id,order_key,request_id,request_key):
    with tempfile.TemporaryDirectory() as root:
        path=Path(root)/'pilot';initialize(path)
        with connect(cfg.database) as src,closing(sqlite3.connect(path/'tcdc.sqlite3')) as dest:
            identity=dest.execute("SELECT value FROM system_metadata WHERE key='rehearsal_workspace_id'").fetchone()[0]
            src.backup(dest)
            dest.execute("INSERT INTO system_metadata(key,value) VALUES('rehearsal_workspace_id',?)",(identity,));dest.commit()
        result=assess(path);print('PILOT ASSESSMENT',json.dumps(result,sort_keys=True),flush=True)
        assert result['invariants_pass'] and result['minimum_record_coverage']
        assert not result['pilot_certified'] and not result['production_ready'] and not result['release']['release_ready']
        print('PASS aggregate synthetic pilot invariants; production and pilot authorization remain blocked',flush=True)
        source=Path(root)/'backup';restored=Path(root)/'restored';snapshot(cfg,source);original=sha(source/'snapshot.sqlite3');report=rehearse(cfg,source,restored);assert sha(source/'snapshot.sqlite3')==original and report['guest_tracking_keys_invalidated'] and report['restore_quarantined']
        print('PASS snapshot unchanged after credential invalidation',flush=True)
        (restored/'rehearsal.sqlite3').rename(restored/'tcdc.sqlite3');rc=Config('test',restored)
        assert restore_quarantined(rc.database)
        try:create_app(rc)
        except ValueError:pass
        else:raise AssertionError('quarantine not enforced')
        print('PASS restored database cannot start WSGI application',flush=True)
        for label,fn in [('order',lambda:Orders(rc).guest(order_id,order_key)),('checkout',lambda:Checkout(rc).guest(order_id,order_key)),('finance',lambda:Finance(rc).guest(order_id,order_key)),('order alerts',lambda:Operations(rc).guest(order_key,'orders',order_id)),('request',lambda:Requests(rc).guest(request_id,request_key)),('request alerts',lambda:Operations(rc).guest(request_key,'requests',request_id))]:
            try:fn()
            except Fault as e:assert e.status==404
            else:raise AssertionError('restored tracking key accepted: '+label)
            print('PASS offline restored '+label+' credential rejected',flush=True)
        assert Orders(cfg).guest(order_id,order_key)['id']==order_id and Requests(cfg).guest(request_id,request_key)['id']==request_id
        print('PASS original order and request keys still work',flush=True)
if __name__=='__main__':run(final_assessment)
