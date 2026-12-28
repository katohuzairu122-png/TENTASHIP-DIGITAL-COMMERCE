"""Actual offline generators and mandatory protection tests; never contact Cloudflare."""
import shutil
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT=Path(__file__).resolve().parent.parent
class TestPilotEmailPipeline(unittest.TestCase):
    def test_runtime_and_provider_preflight(self):
        r=subprocess.run(['node','--test','cloudflare/rehearsal/pilot-email.test.mjs'],cwd=ROOT,capture_output=True,text=True)
        self.assertEqual(r.returncode,0,r.stdout+r.stderr)
    def test_exact_asset_configs_default_off_and_pilot_restricted(self):
        with tempfile.TemporaryDirectory() as td:
            p=Path(td);bundle=p/'bundle.mjs';bundle.write_text('export default {}')
            for stage,script,host in [('staging','scripts/staging-exec-final/gen_config.mjs','commerce-staging.tentaship.com'),('production','scripts/production-deploy/gen_config.mjs','tentaship.uk')]:
                for enabled in ('false','true'):
                    out=p/(stage+enabled)
                    e=dict(os.environ,TCDC_NAMESPACE='a'*32,TCDC_ACCESS_AUD='b'*64,TCDC_ACCESS_ISSUER='https://example-team.cloudflareaccess.com',ASSET_COUNT='33',TCDC_PILOT_EMAIL_ENABLED=enabled,TCDC_PILOT_EMAIL_RECIPIENTS='["pilot@example.test"]')
                    src=ROOT
                    if stage=='production' and enabled=='true':
                        # The committed contract is the Owner-approved PUBLIC runtime: verified-only pilot e-mail needs restricted Access and is refused there.
                        r=subprocess.run(['node',script,str(ROOT),str(out),str(bundle)],env=e,cwd=ROOT,capture_output=True,text=True)
                        self.assertEqual(r.returncode,2,r.stdout+r.stderr); self.assertNotIn('pilot@example.test',r.stdout+r.stderr)
                        src=p/'restricted-src';(src/'cloudflare').mkdir(parents=True,exist_ok=True)
                        for item in ('tcdc','scripts','docs'):
                            if (ROOT/item).exists() and not (src/item).exists(): shutil.copytree(ROOT/item,src/item)
                        shutil.copy(ROOT/'cloudflare/worker.mjs',src/'cloudflare/worker.mjs')
                        if (ROOT/'cloudflare/rehearsal').exists() and not (src/'cloudflare/rehearsal').exists(): shutil.copytree(ROOT/'cloudflare/rehearsal',src/'cloudflare/rehearsal')
                        c=json.loads((ROOT/'cloudflare/production-deployment-contract.json').read_text());c['variables']['TCDC_RUNTIME']='restricted-production-v1'
                        (src/'cloudflare/production-deployment-contract.json').write_text(json.dumps(c))
                    r=subprocess.run(['node',script,str(src),str(out),str(bundle)],env=e,cwd=ROOT,capture_output=True,text=True)
                    self.assertEqual(r.returncode,0,r.stdout+r.stderr)
                    self.assertNotIn('pilot@example.test',r.stdout+r.stderr)
                    cfg=json.loads((out/'wrangler.jsonc').read_text())
                    self.assertEqual(len(list((out/'assets').iterdir())),33)
                    self.assertFalse(cfg['workers_dev']);self.assertFalse(cfg['preview_urls']);self.assertNotIn('routes',cfg)
                    if enabled=='true':
                        self.assertEqual(cfg['send_email'],[{'name':'EMAIL','allowed_destination_addresses':['pilot@example.test'],'allowed_sender_addresses':['support@tentaship.uk']}])
                        self.assertEqual(cfg['vars']['TCDC_PUBLIC_ORIGIN'],'https://'+host)
                    else:self.assertNotIn('send_email',cfg)
    def test_verification_before_any_migration_and_step_scoped_secrets(self):
        for stage in ('staging','production'):
            path=ROOT/'scripts'/f'{stage}-deploy'
            run=(path/'run.sh').read_text()
            self.assertLess(run.index('verify-destinations.mjs'),run.index('10_preflight.sh'))
            self.assertLess(run.index('unset TCDC_PILOT_EMAIL_READ_TOKEN'),run.index('10_preflight.sh'))
            self.assertIn('pilot-email-verified',(path/'15_prepare.sh').read_text())
            self.assertIn('pilot email diagnostic withheld',(path/'common.sh').read_text())
            wf=(ROOT/'.github/workflows'/f'{stage}-deploy.yml').read_text()
            self.assertEqual(wf.count('secrets.TCDC_PILOT_EMAIL_READ_TOKEN'),1)
            self.assertEqual(wf.count('secrets.TCDC_PILOT_EMAIL_RECIPIENTS'),1)
            self.assertIn('environment: '+stage,wf)
            self.assertNotIn('TCDC_PILOT_EMAIL_READ_TOKEN',wf.split('steps:')[0])
if __name__=='__main__':unittest.main()
