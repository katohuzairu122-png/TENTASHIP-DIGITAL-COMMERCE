"""Local OS-authorized operator credential provision and revocation."""
import argparse,json
from .config import Config
from .release import schema_ready
from .platform import Platform
from .identity import Fault

def main():
    p=argparse.ArgumentParser(description=__doc__); sub=p.add_subparsers(dest='action',required=True)
    issue=sub.add_parser('issue');issue.add_argument('--label',required=True);issue.add_argument('--role',choices=['operator','auditor'],required=True);issue.add_argument('--minutes',type=int,default=60);issue.add_argument('--profile',choices=['incident_responder','privacy_reviewer','audit_reviewer'])
    revoke=sub.add_parser('revoke');revoke.add_argument('id');rotate=sub.add_parser('rotate');rotate.add_argument('id');rotate.add_argument('--minutes',type=int,default=60);a=p.parse_args(); cfg=Config.load()
    if cfg.environment not in ('development','test') or not schema_ready(cfg.database):
        p.exit(1,'Explicit initialized local development/test database required\n')
    s=Platform(cfg)
    try:
        if a.action=='issue':print(json.dumps(s.provision(a.label,a.role,a.minutes,a.profile)))
        elif a.action=='rotate':print(json.dumps(s.rotate(a.id,a.minutes)))
        else:s.revoke(a.id);print('revoked')
    except Fault as e:p.exit(1,e.code+'\n')
if __name__=='__main__':main()
