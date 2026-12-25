"""UAT-05E: the production plan is isolated from staging, tentaship.com and other products (static checks; nothing is contacted)."""
import json, os, re, subprocess, tempfile, unittest
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
P = json.loads((ROOT / 'cloudflare/production-deployment-contract.json').read_text())
S = json.loads((ROOT / 'cloudflare/staging-deployment-contract.json').read_text())
ENV = {'TCDC_NAMESPACE': '1' * 32, 'TCDC_ACCESS_AUD': '2' * 64, 'TCDC_ACCESS_ISSUER': 'https://synthetic-team.cloudflareaccess.com', 'TCDC_PRODUCTION_D1_ID': '11111111-2222-3333-4444-555555555555'}
def gen(**over):
    out = Path(tempfile.mkdtemp()) / 'o'
    r = subprocess.run(['python3', str(ROOT / 'scripts/production_wrangler_config.py'), 'HEAD', str(out)], cwd=ROOT, env={**os.environ, **ENV, **over}, capture_output=True, text=True)
    return r, out
class ProductionContract(unittest.TestCase):
    def test_resources_are_distinct_from_staging(self):
        self.assertNotEqual(P['worker']['name'], S['worker']['name'])
        self.assertNotEqual(P['bindings']['DB']['name'], S['bindings']['DB']['name'])
        self.assertNotEqual(P['bindings']['MEDIA']['name'], S['bindings']['MEDIA']['name'])
        self.assertNotIn(S['bindings']['DB']['id'], json.dumps(P))
        self.assertEqual(P['worker']['customDomains'], ['tentaship.uk'])
        self.assertFalse(P['worker']['workers_dev']); self.assertFalse(P['worker']['preview_urls'])
        self.assertNotRegex(json.dumps(P['worker']) + json.dumps(P['variables']), r'tentaship\.com')
    def test_generated_config_has_no_secret_and_restricted_runtime(self):
        r, out = gen(); self.assertEqual(r.returncode, 0, r.stderr)
        cfg = json.loads((out / 'wrangler.jsonc').read_text())
        self.assertEqual(cfg['vars']['TCDC_ENVIRONMENT'], 'production'); self.assertEqual(cfg['vars']['TCDC_RUNTIME'], 'restricted-production-v1')
        self.assertEqual(cfg['routes'], [{'pattern': 'tentaship.uk', 'custom_domain': True}])
        self.assertNotIn('TCDC_MFA_CUSTODY', json.dumps(cfg)); self.assertNotIn('ACCESS_EMAILS', json.dumps(cfg))
        self.assertEqual(sorted(p.name for p in (out / 'assets').iterdir()) != [], True)
    def test_generator_refuses_staging_reuse_and_bad_values(self):
        for over in ({'TCDC_PRODUCTION_D1_ID': '124c227f-2cd6-4373-b02d-cc5f5eafe50e'}, {'TCDC_ACCESS_ISSUER': 'https://evil.example'}, {'TCDC_NAMESPACE': 'zz'}, {'TCDC_ACCESS_AUD': 'x'}, {'TCDC_PRODUCTION_D1_ID': ''}):
            self.assertNotEqual(gen(**over)[0].returncode, 0, over)
if __name__ == '__main__': unittest.main()
