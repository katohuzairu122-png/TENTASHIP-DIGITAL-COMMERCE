"""Conservative local release disposition. No command or manifest grants production authority."""
import json
import argparse
from .release import preflight
from .config import Config

# Fixed dispositions reflect unresolved prerequisites, not a user-editable approval file.
GATES = (
    ('RB-01','P0','Ratified production stack, infrastructure and budget'),
    ('RB-02','P0','Real verified identity, recovery, MFA and staff authorization'),
    ('RB-03','P0','Browser journeys, accessibility and secure production media'),
    ('RB-04','P0','Approved stock semantics, expiry worker and sustained concurrency'),
    ('RB-05','P1','Advanced booking and quotation gaps or explicit pilot exclusion'),
    ('RB-06','conditional P0','Authorized finance, tax and fulfilment or explicit exclusion'),
    ('RB-07','P1','Merchant console, notifications and analytics acceptance'),
    ('RB-08','P1','Approved pilot industry and operational acceptance'),
    ('RB-09','P0','Approved licensing policy and comprehensive enforcement'),
    ('RB-10','P0','Human institutional identities, MFA and independent audit'),
    ('RB-11','P0','Legal review, data governance and encrypted recovery'),
    ('RB-12','conditional P0','Verified integration security or explicit exclusion'),
    ('RB-13','P0','Hosted staging, browser, independent security and signed release'),
)
DECISIONS=('Stack and repository','Providers, regions and budget','Pilot scope and industries','Brand and domains','Pricing and licensing','Payments, tax and fulfilment','Privacy, security and legal policies','Acceptance and recovery targets')

def disposition(config):
    local=preflight(config)
    return {'candidate':'0.38.0','decision':'NO_GO','owner_authorized':False,
            'production_supported':False,'release_ready':False,
            'local_schema_ready':local['schema_manifest_matches'], 'restore_quarantined':local['restore_quarantined'],
            'gates':[{'id':i,'priority':p,'status':'open','required':r} for i,p,r in GATES],
            'owner_decisions':[{'id':f'OD-{n:02d}','status':'pending','subject':d} for n,d in enumerate(DECISIONS,1)],
            'pcom_architecture':'PCOM-ARCH v1.0','pcom_scope':'local_implementation_only','pcom_public_activation_authorized':False,'externally_enabled':False,'hosted_staging_certified':False}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--require-production-ready',action='store_true',help='Return nonzero while production is blocked')
    args=parser.parse_args()
    result=disposition(Config.load());print(json.dumps(result,indent=2))
    return 2 if args.require_production_ready else 0

if __name__=='__main__':raise SystemExit(main())
