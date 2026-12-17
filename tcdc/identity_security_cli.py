"""Trusted local synthetic challenge issuance; never use for real email verification."""
import argparse,json
from .config import Config
from .identity import Fault
from .identity_security import IdentitySecurity
from .release import schema_ready

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('purpose',choices=['verify','recover']);p.add_argument('email');a=p.parse_args();cfg=Config.load()
    if cfg.environment not in ('development','test') or not schema_ready(cfg.database):p.exit(1,'Local database not ready\n')
    try: print(json.dumps(IdentitySecurity(cfg.database).issue_local(a.email,a.purpose)))
    except Fault as e:p.exit(1,e.code+'\n')
if __name__=='__main__':main()
