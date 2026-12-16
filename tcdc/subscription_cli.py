"""Trusted local operator commands. Synthetic billing only; no provider credentials."""
import argparse,json
from .config import Config
from .identity import Fault
from .subscriptions import Subscriptions
from .release import schema_ready

def main():
    p=argparse.ArgumentParser(description=__doc__);sp=p.add_subparsers(dest='action',required=True)
    policy=sp.add_parser('policy');policy.add_argument('mode',choices=['strict','local_compatibility'])
    sim=sp.add_parser('rehearse');sim.add_argument('business');sim.add_argument('reference');sim.add_argument('currency');sim.add_argument('expected',type=int);sim.add_argument('observed',type=int)
    for sub in (policy,sim):
        sub.add_argument('--revision',type=int,required=True);sub.add_argument('--operator',required=True);sub.add_argument('--reason',required=True)
    a=p.parse_args();cfg=Config.load()
    if not schema_ready(cfg.database):p.exit(1,'Database not ready; explicit migration required.\n')
    s=Subscriptions(cfg.database)
    try:result=s.policy(a.mode=='strict',a.revision,a.operator,a.reason) if a.action=='policy' else s.rehearse(a.business,a.revision,a.reference,a.currency,a.expected,a.observed,a.operator,a.reason)
    except Fault as ex:p.exit(1,ex.code+'\n')
    print(json.dumps(result,indent=2))
if __name__=='__main__':main()
