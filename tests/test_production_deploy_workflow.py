"""TCDC-PRODUCTION-FINAL-R02: the production deployment pipeline is protected, disabled by default and isolated from staging.
Static and local functional checks only; nothing here contacts Cloudflare or deploys."""
import json, os, re, shutil, subprocess, tempfile, unittest
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
WF = (ROOT / '.github/workflows/production-deploy.yml').read_text()
PD = ROOT / 'scripts/production-deploy'
STAGING_D1 = '124c227f-2cd6-4373-b02d-cc5f5eafe50e'
def run(*a, env=None, cwd=ROOT):
    return subprocess.run(a, capture_output=True, text=True, cwd=cwd, env={**os.environ, **(env or {})})

class WorkflowProtection(unittest.TestCase):
    def test_only_manual_dispatch(self):
        on = WF.split('\non:\n')[1].split('\npermissions:')[0]
        self.assertIn('workflow_dispatch:', on)
        for bad in ('push:', 'pull_request', 'schedule:', 'workflow_run:', 'repository_dispatch'):
            self.assertNotIn(bad, on)
    def test_environment_default_branch_and_confirmation(self):
        self.assertIn('environment: production', WF)
        self.assertIn('refs/heads/${{ github.event.repository.default_branch }}', WF)
        self.assertIn('DEPLOY TO PRODUCTION', WF)
        self.assertNotIn('DEPLOY TO STAGING', WF)
    def test_deploy_mode_is_disabled_until_gates_and_variable(self):
        self.assertIn('vars.PRODUCTION_DEPLOY_ENABLED', WF)
        self.assertIn('scripts/production-deploy/check_gates.mjs', WF)
        self.assertIn('RELEASE.pin is not filled in', WF)
    def test_secrets_are_step_scoped_not_job_level(self):
        job_env = WF.split('    env:\n      MODE:')[1].split('steps:')[0]
        self.assertNotIn('secrets.', job_env)
        self.assertEqual(WF.count('secrets.CLOUDFLARE_API_TOKEN'), 2)   # exactly the two steps that need it
        self.assertNotRegex(WF, r'echo\s+"?\$\{?(CLOUDFLARE_API_TOKEN|TCDC_NAMESPACE|TCDC_ACCESS_AUD)\b')
    def test_ci_gate_runs_on_release_and_run_commit_and_uses_production_package_verifier(self):
        self.assertIn('gate_commit "$SRC" "release commit"', WF)
        self.assertIn('scripts/production-deploy/verify_package.py', WF)
        self.assertNotIn('verify_release_package.py', WF)
    def test_no_staging_resource_reachable_from_production_files(self):
        for f in [ROOT / '.github/workflows/production-deploy.yml', *PD.glob('*')]:
            text = f.read_text()
            self.assertNotIn(STAGING_D1, text.replace('STAGING_D1=\'' + STAGING_D1 + '\'', '').replace("STAGING_D1='" + STAGING_D1 + "'", ''), f.name) if f.name != 'gen_config.mjs' else None
            self.assertNotIn('commerce-staging', text, f.name)
            self.assertNotIn('tentaship-commerce-db-staging', text, f.name)
            self.assertNotIn('infinicus_db', text, f.name)

class DisabledByDefault(unittest.TestCase):
    def test_release_pin_unset_fixture_refuses(self):
        # The checked-in pin must eventually be filled by the Owner in a pins-only PR.
        # Separately prove that the runtime refuses both an unset and a partial pin.
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / 'RELEASE.pin'
            for source, bundle, message in (
                ('UNSET', 'UNSET', 'RELEASE.pin is not filled in'),
                ('a' * 40, 'UNSET', 'RELEASE.pin has malformed values'),
            ):
                f.write_text(f'SOURCE_COMMIT={source}\nBUNDLE_SHA256={bundle}\nASSET_COUNT=33\nMIGRATION_0047_SHA256={"b" * 64}\n')
                r = run('bash', '-c', 'RUN_DIR=$(mktemp -d) SRC_DIR=/nonexistent source scripts/production-deploy/common.sh',
                        env={'RELEASE_PIN_FILE': str(f)})
                self.assertNotEqual(r.returncode, 0)
                self.assertIn(message, r.stderr)

    def test_actual_gate_register_is_valid_and_open_fixture_refuses(self):
        # Recording owner-approved evidence later must not require disabling this test.
        g = json.loads((PD / 'GATES.json').read_text())['gates']
        self.assertEqual(len(g), 10)
        for k, v in g.items():
            self.assertIn(v['status'], ('open', 'passed'), k)
            self.assertIsInstance(v['evidence'], str, k)
            if v['status'] == 'open':
                self.assertEqual(v['evidence'], '', k)
            else:
                self.assertGreaterEqual(len(v['evidence'].strip()), 8, k)
        r = run('node', 'scripts/production-deploy/check_gates.mjs')
        self.assertEqual(r.returncode, 0 if all(v['status'] == 'passed' for v in g.values()) else 1)
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / 'g.json'
            f.write_text(json.dumps({'gates': {k: {'status': 'open', 'evidence': ''} for k in g}}))
            r = run('node', 'scripts/production-deploy/check_gates.mjs', str(f))
            self.assertEqual(r.returncode, 1)
            self.assertIn('production deployment is disabled', r.stderr)
    def test_gate_check_needs_every_gate_passed_with_evidence(self):
        g = json.loads((PD / 'GATES.json').read_text())
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / 'g.json'
            for k in g['gates']: g['gates'][k] = {'status': 'passed', 'evidence': 'recorded in run 123'}
            f.write_text(json.dumps(g)); self.assertEqual(run('node', 'scripts/production-deploy/check_gates.mjs', str(f)).returncode, 0)
            first = next(iter(g['gates'])); g['gates'][first]['evidence'] = 'x'; f.write_text(json.dumps(g))
            self.assertEqual(run('node', 'scripts/production-deploy/check_gates.mjs', str(f)).returncode, 1, 'short evidence is refused')
            g['gates'][first] = {'status': 'open', 'evidence': 'recorded in run 123'}; f.write_text(json.dumps(g))
            self.assertEqual(run('node', 'scripts/production-deploy/check_gates.mjs', str(f)).returncode, 1)
            f.write_text(json.dumps({'gates': {}})); self.assertEqual(run('node', 'scripts/production-deploy/check_gates.mjs', str(f)).returncode, 1, 'empty gate list is refused')


    def test_gate_checker_requires_every_named_mandatory_gate(self):
        g = json.loads((PD / 'GATES.json').read_text())['gates']
        passed = {k: {'status': 'passed', 'evidence': 'recorded in run 123'} for k in g}
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / 'g.json'
            f.write_text(json.dumps({'gates': passed}))
            self.assertEqual(run('node', 'scripts/production-deploy/check_gates.mjs', str(f)).returncode, 0)
            for key in passed:
                with self.subTest(missing=key):
                    incomplete = {k: v for k, v in passed.items() if k != key}
                    f.write_text(json.dumps({'gates': incomplete}))
                    r = run('node', 'scripts/production-deploy/check_gates.mjs', str(f))
                    self.assertEqual(r.returncode, 1)
                    self.assertIn(key, r.stderr)
                    # A replacement with positive evidence must not satisfy the missing named gate.
                    incomplete['replacement_gate'] = {'status': 'passed', 'evidence': 'recorded in run 456'}
                    f.write_text(json.dumps({'gates': incomplete}))
                    self.assertEqual(run('node', 'scripts/production-deploy/check_gates.mjs', str(f)).returncode, 1)
            f.write_text(json.dumps({'gates': {**passed, 'unexpected_gate': {'status': 'passed', 'evidence': 'recorded in run 123'}}}))
            self.assertEqual(run('node', 'scripts/production-deploy/check_gates.mjs', str(f)).returncode, 1)

    def test_gate_checker_refuses_malformed_gate_register(self):
        g = json.loads((PD / 'GATES.json').read_text())['gates']
        passed = {k: {'status': 'passed', 'evidence': 'recorded in run 123'} for k in g}
        key = next(iter(passed))
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / 'g.json'
            for payload in ('invalid json', '{}', '{"gates":null}', '{"gates":[]}',
                            json.dumps({'gates': {**passed, key: None}}),
                            json.dumps({'gates': {**passed, key: {'status': 'passed', 'evidence': 12345678}}})):
                with self.subTest(payload=payload):
                    f.write_text(payload)
                    r = run('node', 'scripts/production-deploy/check_gates.mjs', str(f))
                    self.assertEqual(r.returncode, 1)
                    self.assertIn('production deployment is disabled', r.stderr)

class IsolationAndConfig(unittest.TestCase):
    NS, AUD, ISS = 'a' * 32, 'b' * 40, 'https://example-team.cloudflareaccess.com'
    def gen(self, src=ROOT, **env):
        allowed = re.findall(r"'([^']+)'", re.search(r"const allowed=new Set\(\[(.*?)\]\)", (ROOT / 'cloudflare/worker.mjs').read_text()).group(1))
        out = tempfile.mkdtemp(); bundle = Path(out) / 'b.mjs'; bundle.write_text('export default {}')
        e = {'TCDC_NAMESPACE': self.NS, 'TCDC_ACCESS_AUD': self.AUD, 'TCDC_ACCESS_ISSUER': self.ISS, 'ASSET_COUNT': str(len(allowed)), **env}
        r = run('node', 'scripts/production-deploy/gen_config.mjs', str(src), out + '/o', str(bundle), env=e)
        return r, Path(out) / 'o'
    def test_generated_config_targets_only_production_resources(self):
        r, o = self.gen(); self.assertEqual(r.returncode, 0, r.stderr)
        cfg = json.loads((o / 'wrangler.jsonc').read_text())
        self.assertEqual(cfg['name'], 'tentaship-commerce-production')
        self.assertEqual(cfg['d1_databases'][0]['database_name'], 'tentaship-commerce-db-production')
        self.assertNotEqual(cfg['d1_databases'][0]['database_id'], STAGING_D1)
        self.assertEqual(cfg['r2_buckets'][0]['bucket_name'], 'tentaship-commerce-media-production')
        self.assertNotIn('routes', cfg); self.assertIs(cfg['workers_dev'], False); self.assertIs(cfg['preview_urls'], False)
        self.assertEqual(cfg['vars']['TCDC_RUNTIME'], 'public-production-v1'); self.assertEqual(cfg['vars']['TCDC_PUBLIC_HOST'], 'tentaship.uk')
        self.assertNotIn('TCDC_ACCESS_AUD', cfg['vars']); self.assertNotIn('TCDC_ACCESS_ISSUER', cfg['vars'], 'the public runtime never carries Access variables')
        self.assertEqual(cfg['triggers'], {'crons': []})
    def _src_with(self, mutate):
        d = tempfile.mkdtemp(); src = Path(d) / 'src'; (src / 'cloudflare').mkdir(parents=True); shutil.copytree(ROOT / 'tcdc', src / 'tcdc')
        shutil.copy(ROOT / 'cloudflare/worker.mjs', src / 'cloudflare/worker.mjs')
        c = json.loads((ROOT / 'cloudflare/production-deployment-contract.json').read_text()); mutate(c); (src / 'cloudflare/production-deployment-contract.json').write_text(json.dumps(c)); return src
    def test_restricted_mode_still_works_only_with_access_inputs_and_keeps_them(self):
        src = self._src_with(lambda c: c['variables'].update(TCDC_RUNTIME='restricted-production-v1'))
        r, o = self.gen(src=src); self.assertEqual(r.returncode, 0, r.stderr); v = json.loads((o / 'wrangler.jsonc').read_text())['vars']
        self.assertEqual(v['TCDC_RUNTIME'], 'restricted-production-v1'); self.assertEqual(v['TCDC_ACCESS_AUD'], self.AUD); self.assertEqual(v['TCDC_ACCESS_ISSUER'], self.ISS)
        for bad in ({'TCDC_ACCESS_AUD': 'short'}, {'TCDC_ACCESS_ISSUER': 'http://x.cloudflareaccess.com'}, {'TCDC_ACCESS_ISSUER': 'https://evil.example.com'}):
            self.assertEqual(self.gen(src=src, **bad)[0].returncode, 2, bad)
    def test_public_mode_refuses_pilot_email(self):
        r, _ = self.gen(TCDC_PILOT_EMAIL_ENABLED='true'); self.assertEqual(r.returncode, 2, r.stderr)
    def test_bad_inputs_are_refused(self):
        for bad in ({'TCDC_NAMESPACE': 'z' * 32}, {'ASSET_COUNT': '1'}):
            r, _ = self.gen(**bad); self.assertEqual(r.returncode, 2, bad)
    def test_staging_database_or_wrong_runtime_in_the_contract_is_refused(self):
        with tempfile.TemporaryDirectory() as d:
            src = Path(d) / 'src'; (src / 'cloudflare').mkdir(parents=True); shutil.copytree(ROOT / 'tcdc', src / 'tcdc')
            shutil.copy(ROOT / 'cloudflare/worker.mjs', src / 'cloudflare/worker.mjs')
            base = json.loads((ROOT / 'cloudflare/production-deployment-contract.json').read_text())
            for mutate in (lambda c: c['bindings']['DB'].update(id=STAGING_D1), lambda c: c['bindings']['DB'].update(name='tentaship-commerce-db-staging'), lambda c: c['variables'].update(TCDC_RUNTIME='unreviewed-runtime-v9'), lambda c: c['worker'].update(customDomains=['tentaship.com'])):
                c = json.loads(json.dumps(base)); mutate(c); (src / 'cloudflare/production-deployment-contract.json').write_text(json.dumps(c))
                r, _ = self.gen(src=src); self.assertEqual(r.returncode, 2, r.stderr)

class VerifyOnlyIsReadOnly(unittest.TestCase):
    def test_no_mutating_calls_in_preflight_prepare_backup(self):
        for n in ('10_preflight.sh', '15_prepare.sh', '20_backup.sh'):
            t = (PD / n).read_text()
            self.assertNotRegex(t, r'd1 execute[^\n]*--file', n)
            self.assertNotRegex(t, r'WR deploy(?![^\n]*--dry-run)', n)
            for bad in ('secret put', 'secret delete', 'rollback', 'versions deploy', 'd1 migrations', 'time-travel restore', 'DELETE FROM', 'DROP ', 'INSERT INTO', 'UPDATE '):
                self.assertNotIn(bad, t, n + ': ' + bad)
    def test_run_order_and_deploy_guards(self):
        run_sh = (PD / 'run.sh').read_text()
        self.assertRegex(run_sh, r'10_preflight.*15_prepare.*20_backup')
        self.assertIn('[ "$MODE" = deploy ]', run_sh)
        self.assertIn('backup.done', (PD / '30_migrate.sh').read_text()); self.assertIn('migrations.done', (PD / '40_deploy.sh').read_text())
        self.assertIn('deploy.ready', (PD / '40_deploy.sh').read_text())
        self.assertIn('BASELINE_VERSION', (PD / '30_migrate.sh').read_text())
    def test_ledger_and_pin_constants(self):
        c = (PD / 'common.sh').read_text()
        self.assertIn('EXPECTED_BEFORE=46; EXPECTED_AFTER=47', c); self.assertIn('0047_capacity.sql', c)
        pin = (PD / 'RELEASE.pin').read_text(); sha = __import__('hashlib').sha256((ROOT / 'migrations/0047_capacity.sql').read_bytes()).hexdigest()
        values = dict(line.split('=', 1) for line in pin.splitlines() if line and not line.startswith('#'))
        self.assertEqual(values['MIGRATION_0047_SHA256'], sha)
        pins = [values[k] for k in ('SOURCE_COMMIT', 'BUNDLE_SHA256', 'ASSET_COUNT')]
        if 'UNSET' in pins:
            self.assertEqual(pins, ['UNSET'] * 3, 'a partial pin is not a valid release state')
        else:
            self.assertRegex(pins[0], r'^[0-9a-f]{40}$')
            self.assertRegex(pins[1], r'^[0-9a-f]{64}$')
            self.assertRegex(pins[2], r'^[1-9][0-9]*$')
    def test_all_scripts_parse(self):
        for f in PD.glob('*.sh'): self.assertEqual(run('bash', '-n', str(f)).returncode, 0, f.name)

if __name__ == '__main__':
    unittest.main()
