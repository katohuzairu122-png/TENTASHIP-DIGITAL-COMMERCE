"""Trusted operator CLI. OS-level access is authority in the local prototype only."""
import argparse,json
from .config import Config
from .db import migrate
from .licensing import Licensing
from .identity import Fault

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('action',choices=['issue','renew','suspend','resume','terminate','change_plan']);p.add_argument('business_id');p.add_argument('--revision',type=int,required=True);p.add_argument('--operator',required=True);p.add_argument('--reason',required=True);p.add_argument('--plan');p.add_argument('--days',type=int);p.add_argument('--deployment',choices=['shared','dedicated_requested']);a=p.parse_args()
    cfg=Config.load();migrate(cfg.database)
    try: print(json.dumps(Licensing(cfg.database).change(a.business_id,a.action,a.revision,a.operator,a.reason,a.plan,a.days,a.deployment),indent=2))
    except Fault as e: p.exit(1,e.code+'\n')
if __name__=='__main__': main()
