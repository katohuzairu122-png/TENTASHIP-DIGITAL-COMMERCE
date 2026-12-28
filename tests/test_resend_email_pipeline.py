"""TCDC-EMAIL-01: the Resend mode is off by default, fails closed, never carries a key through Git, and cannot be combined with the pilot mailer."""
import json, re, subprocess, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
JS = """import {configureResendEmail as c} from './scripts/resend-email/config.mjs';
const [runtime,envJson]=process.argv.slice(1);const cfg={vars:{TCDC_RUNTIME:runtime}};
try{const on=c(cfg,JSON.parse(envJson));console.log(JSON.stringify({on,vars:cfg.vars}));}catch(e){console.log(JSON.stringify({error:e.message}));}"""


def gen(runtime, env):
    r = subprocess.run(['node', '--input-type=module', '-e', JS, runtime, json.dumps(env)], cwd=ROOT, capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


class ResendConfig(unittest.TestCase):
    def test_off_by_default(self):
        for env in ({}, {'TCDC_RESEND_EMAIL_ENABLED': ''}, {'TCDC_RESEND_EMAIL_ENABLED': 'false'}):
            out = gen('public-production-v1', env)
            self.assertFalse(out['on']); self.assertNotIn('TCDC_EMAIL_MODE', out['vars'])

    def test_enabled_sets_only_non_secret_variables(self):
        for runtime, origin in (('public-production-v1', 'https://tentaship.uk'), ('restricted-production-v1', 'https://tentaship.uk'), ('restricted-staging-v1', 'https://commerce-staging.tentaship.com')):
            out = gen(runtime, {'TCDC_RESEND_EMAIL_ENABLED': 'true'})
            self.assertTrue(out['on'])
            self.assertEqual(out['vars']['TCDC_EMAIL_MODE'], 'resend')
            self.assertEqual(out['vars']['TCDC_EMAIL_FROM'], 'Tentaship Commerce <accounts@mail.tentaship.uk>')
            self.assertEqual(out['vars']['TCDC_PUBLIC_ORIGIN'], origin)
            self.assertFalse([k for k in out['vars'] if 'KEY' in k or 'SECRET' in k or 'TOKEN' in k])

    def test_refusals(self):
        self.assertIn('error', gen('public-production-v1', {'TCDC_RESEND_EMAIL_ENABLED': 'yes'}))
        self.assertIn('error', gen('public-production-v1', {'TCDC_RESEND_EMAIL_ENABLED': 'true', 'TCDC_PILOT_EMAIL_ENABLED': 'true'}))
        self.assertIn('error', gen('isolated-worker-v1', {'TCDC_RESEND_EMAIL_ENABLED': 'true'}))


class PipelineGates(unittest.TestCase):
    def read(self, p): return (ROOT / p).read_text()

    def test_secret_must_exist_before_enabling(self):
        for d in ('production', 'staging'):
            s = self.read(f'scripts/{d}-deploy/15_prepare.sh')
            gate = s.index('*" TCDC_RESEND_API_KEY "*)')
            self.assertLess(gate, s.index('touch "$RUN_DIR/deploy.ready"'), 'the secret gate must run before the deploy is marked ready')
            self.assertIn('the Owner must add it first', s)
            self.assertLess(s.index('resend variable'), s.index('rm -f "$RUN_DIR/dry-run.log"'), 'dry-run variable checks must read the log before it is deleted')
            run = self.read(f'scripts/{d}-deploy/run.sh')
            self.assertIn('cannot both be enabled', run); self.assertIn('invalid resend enable flag', run)

    def test_generators_and_workflows_wire_the_flag_only(self):
        for g in ('scripts/production-deploy/gen_config.mjs', 'scripts/staging-exec-final/gen_config.mjs'):
            self.assertIn('configureResendEmail(cfg,process.env)', self.read(g))
        for w in ('staging', 'production'):
            y = self.read(f'.github/workflows/{w}-deploy.yml')
            self.assertIn('TCDC_RESEND_EMAIL_ENABLED: ${{ vars.TCDC_RESEND_EMAIL_ENABLED }}', y)
            self.assertNotIn('secrets.TCDC_RESEND_API_KEY', y, 'the API key is a Worker secret and never flows through the workflow')

    def test_contracts_do_not_require_the_secret(self):
        for f in ('cloudflare/production-deployment-contract.json', 'cloudflare/staging-deployment-contract.json'):
            self.assertNotIn('TCDC_RESEND_API_KEY', json.loads(self.read(f)).get('requiredSecretNames', []), 'the provider is optional and off by default')

    def test_no_resend_key_shaped_value_in_tracked_sources(self):
        files = subprocess.run(['git', 'ls-files'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
        pat = re.compile(r're_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}')
        hits = [f for f in files if f.endswith(('.mjs', '.js', '.py', '.sh', '.yml', '.json', '.md')) and pat.search((ROOT / f).read_text(errors='ignore'))]
        self.assertEqual(hits, [])

    def test_worker_degrades_to_disabled_on_bad_configuration(self):
        s = self.read('cloudflare/worker.mjs')
        self.assertRegex(s, r"catch\{mailer=disabledMailer;\}")
        self.assertIn("env.TCDC_EMAIL_MODE==='resend'", s)


if __name__ == '__main__':
    unittest.main()
