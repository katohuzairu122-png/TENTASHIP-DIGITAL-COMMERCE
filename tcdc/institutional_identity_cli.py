"""Explicit synthetic OS-operator institutional enrollment and lifecycle."""
import argparse
import json
import os
from .config import Config
from .identity import Fault
from .institutional_identity import InstitutionalIdentity


def main():
    p=argparse.ArgumentParser(description=__doc__)
    sub=p.add_subparsers(dest='action',required=True)
    issue=sub.add_parser('issue');issue.add_argument('email');issue.add_argument('label');issue.add_argument('role')
    for action in ('reissue','disable'):
        a=sub.add_parser(action);a.add_argument('id');a.add_argument('revision',type=int)
    sub.add_parser('list')
    args=p.parse_args()
    try:
        if os.environ.get('TCDC_ENV')!='test':raise ValueError('Explicit test required')
        service=InstitutionalIdentity(Config.load())
        if args.action=='issue':result=service.issue(args.email,args.label,args.role)
        elif args.action=='list':result=service.list()
        else:result=getattr(service,args.action)(args.id,args.revision)
        print(json.dumps(result,sort_keys=True))
    except (Fault,ValueError,OSError):
        p.exit(1,'Institutional identity operation blocked\n')


if __name__=='__main__':main()
