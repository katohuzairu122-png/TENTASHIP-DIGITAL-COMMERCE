"""TCDC-FINAL-R01E: static and offline behavioural tests for the Owner-authorized staging deployment workflow. Nothing here contacts GitHub or
Cloudflare: Wrangler is replaced by tests/support/fake_wrangler.py over a local SQLite file; no credential exists."""
import hashlib, json, os, pathlib, re, shutil, sqlite3, subprocess, tempfile, unittest
ROOT = pathlib.Path(__file__).resolve().parent.parent
TXT = (ROOT / '.github/workflows/staging-deploy.yml').read_text()
SH = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
class WorkflowShape(unittest.TestCase):
    def test_manual_only_and_protected(self):
        on = re.search(r'^on:\n((?:  .*\n|\n)+)', TXT, re.M).group(1)
        self.assertEqual(re.findall(r'^  (\w+):', on, re.M), ['workflow_dispatch'], 'must never run on push or pull_request')
        self.assertRegex(TXT, r'(?m)^    environment: staging\b')
        self.assertRegex(TXT, r'(?m)^concurrency:\n  group: tcdc-staging-deploy\n  cancel-in-progress: false')
        self.assertRegex(TXT, r'(?m)^permissions:\n  contents: read\n  checks: read\n(?=\S)')
        self.assertRegex(TXT, r'(?m)^    needs: authorize$')
    def test_inputs_require_commit_and_typed_confirmation(self):
        self.assertRegex(TXT, r'source_commit:\n(?:        .*\n)*?        required: true')
        self.assertRegex(TXT, r'default: verify-only')
        self.assertIn('DEPLOY TO STAGING', TXT); self.assertIn('default_branch', TXT); self.assertIn('check-runs', TXT)
    def test_secrets_only_from_environment_and_never_echoed(self):
        txt = TXT
        for s in ('CLOUDFLARE_API_TOKEN', 'TCDC_NAMESPACE', 'TCDC_ACCESS_AUD'): self.assertIn('secrets.' + s, txt)
        self.assertNotRegex(re.sub(r'echo "::add-mask::\$\w+"', '', txt), r'echo[^\n]*\$\{?(CLOUDFLARE_API_TOKEN|TCDC_NAMESPACE|TCDC_ACCESS_AUD)')
        self.assertIn('::add-mask::$TCDC_NAMESPACE', txt)
        self.assertNotRegex(txt, r'[a-f0-9]{32}'); self.assertNotIn('b0ca727d', txt.replace('b0ca727d821092e2e14720223ac07edb', ''))
        for forbidden in ('pull_request_target', 'production', 'workers.dev', 'pages deploy'): self.assertNotIn(forbidden, txt)
    def test_secrets_are_step_scoped_not_job_scoped(self):
        deploy = TXT[TXT.index('\n  deploy:'):]
        header = deploy[:deploy.index('    steps:')]
        for n in ('secrets.CLOUDFLARE_API_TOKEN', 'secrets.TCDC_NAMESPACE', 'secrets.TCDC_ACCESS_AUD'): self.assertNotIn(n, header)
        steps = re.split(r'\n      - ', deploy[deploy.index('    steps:'):])
        holders = [x.splitlines()[0] for x in steps if 'secrets.CLOUDFLARE_API_TOKEN' in x]
        self.assertEqual(len(holders), 2, holders)
        for x in steps:
            if x.startswith(('uses:', 'name: Install', 'name: Build', 'name: Unpack', 'name: Redacted')): self.assertNotIn('secrets.', x)
    def test_verify_only_scripts_cannot_mutate(self):
        run = (ROOT / 'scripts/staging-deploy/run.sh').read_text()
        self.assertRegex(run, r'if \[ "\$MODE" = deploy \]; then bash "\$D/30_migrate.sh"; bash "\$D/40_deploy.sh"; bash "\$D/50_accept.sh"; fi')
        self.assertNotIn('30_migrate', run.split('if [ "$MODE" = deploy ]')[0]); self.assertNotIn('40_deploy', run.split('if [ "$MODE" = deploy ]')[0])
        for f in ('common.sh', '10_preflight.sh', '20_backup.sh'):
            t = (ROOT / 'scripts/staging-deploy' / f).read_text()
            self.assertNotRegex(t, r'--file|wrangler[^\n]* deploy\b|WR deploy\b|\bversions deploy|d1 (create|delete|migrations)|\bsecret (put|delete)|r2 ')
            for q in re.findall(r'sql "([^"]*)"', t): self.assertRegex(q.strip(), r'^(SELECT|PRAGMA foreign_key_check|\$union)', q)
    def test_target_is_fixed_to_staging(self):
        c = (ROOT / 'scripts/staging-deploy/common.sh').read_text()
        self.assertIn('DB_NAME=tentaship-commerce-db-staging', c); self.assertIn('WORKER=tentaship-commerce-staging', c); self.assertIn('HOST=commerce-staging.tentaship.com', c)
        contract = json.loads((ROOT / 'cloudflare/staging-deployment-contract.json').read_text())
        self.assertEqual(contract['worker']['name'], 'tentaship-commerce-staging'); self.assertFalse(contract['worker']['productionAuthorized'])
        self.assertEqual(contract['bindings']['DB']['name'], 'tentaship-commerce-db-staging'); self.assertEqual(contract['bindings']['MEDIA']['name'], 'tentaship-commerce-media-staging')
        for t in ('infinicus_db', 'tentaship-production', 'loyalty', 'studio'):
            for f in ('scripts/staging-deploy', 'scripts/staging-exec-final', '.github/workflows/staging-deploy.yml'):
                p = ROOT / f; files = [p] if p.is_file() else list(p.glob('*'))
                for x in files: self.assertNotIn(t, x.read_text().lower(), (t, str(x)))
    def test_evidence_excludes_database_export_and_secrets(self):
        txt = TXT
        ev = txt[txt.index('Redacted audit evidence'):]
        self.assertNotIn('staging-pre-release.sql', ev); self.assertNotIn('wrangler.jsonc', ev); self.assertIn('BACKUP.SHA256', ev)
    def test_scripts_parse(self):
        for f in sorted((ROOT / 'scripts/staging-deploy').glob('*.sh')) + sorted((ROOT / 'scripts/staging-exec-final').glob('*.sh')):
            self.assertEqual(subprocess.run(['bash', '-n', str(f)]).returncode, 0, f.name)
    def test_pin_values_are_unset_or_wellformed_and_not_obsolete(self):
        pin = (ROOT / 'scripts/staging-exec-final/RELEASE.pin').read_text()
        c = re.search(r'^SOURCE_COMMIT=(\S+)', pin, re.M).group(1); b = re.search(r'^BUNDLE_SHA256=(\S+)', pin, re.M).group(1)
        self.assertEqual(c == 'UNSET', b == 'UNSET')
        if c != 'UNSET': self.assertRegex(c, r'^[0-9a-f]{40}$'); self.assertRegex(b, r'^[0-9a-f]{64}$')
        self.assertNotIn('686f39304c1dddf8a0b799975a2f59dc228d7d41b00602bcc1f1166e17714695', pin)  # obsolete pre-ACCEPTANCE-01 bundle
    def test_pins_and_package_contract(self):
        pin = (ROOT / 'scripts/staging-exec-final/RELEASE.pin').read_text()
        self.assertEqual(re.search(r'MIGRATION_0042_SHA256=(\w+)', pin).group(1), SH(ROOT / 'migrations/0042_location_management.sql'))
        self.assertEqual(re.search(r'MIGRATION_0043_SHA256=(\w+)', pin).group(1), SH(ROOT / 'migrations/0043_free_onboarding.sql'))
GATE = ROOT / 'scripts/staging-deploy/ci_gate.mjs'
REQ = ['Local acceptance (Python 3.13)', 'Local acceptance (Python 3.11)', 'browser', 'escrow (ubuntu-latest)', 'escrow (windows-latest)', 'atomic-probe', 'd1-runtime', 'runtime', 'container', 'release-package']
def chk(name, status='completed', conclusion='success', run=100):
    return {'name': name, 'status': status, 'conclusion': conclusion if status == 'completed' else None, 'details_url': f'https://github.com/o/r/actions/runs/{run}/job/1'}
def gate(checks, runs=None, total=None):
    t = pathlib.Path(tempfile.mkdtemp())
    (t / 'c.json').write_text(json.dumps({'total_count': len(checks) if total is None else total, 'check_runs': checks}))
    (t / 'r.json').write_text(json.dumps(runs if runs is not None else {'workflow_runs': [{'id': 999, 'path': '.github/workflows/staging-deploy.yml'}, {'id': 100, 'path': '.github/workflows/ci.yml'}]}))
    r = subprocess.run(['node', str(GATE), str(t / 'c.json'), str(t / 'r.json'), 'e' * 40], capture_output=True, text=True); return r.returncode, r.stdout + r.stderr
OWN = lambda status='in_progress', conclusion=None: {'name': 'authorize-and-verify-source', 'status': status, 'conclusion': conclusion, 'details_url': 'https://github.com/o/r/actions/runs/999/job/7'}

@unittest.skipUnless(shutil.which('node'), 'node needed')
class CiGateDeadlock(unittest.TestCase):
    def test_own_unfinished_authorize_job_does_not_block(self):   # the actual failure: e8a5487 green, own authorize job in_progress on the run commit
        code, out = gate([chk(n) for n in REQ] + [OWN()]); self.assertEqual(code, 0, out); self.assertIn('1 of this workflow excluded', out)
    def test_own_later_jobs_and_failed_own_job_are_excluded_too(self):
        code, out = gate([chk(n) for n in REQ] + [OWN('completed', 'failure'), {**OWN(), 'name': 'staging-verify-only'}]); self.assertEqual(code, 0, out)
    def test_release_commit_without_own_checks_passes(self):
        self.assertEqual(gate([chk(n) for n in REQ])[0], 0)
    def test_extra_path_filtered_checks_must_be_green_when_present(self):
        self.assertEqual(gate([chk(n) for n in REQ] + [chk('PostgreSQL 16 disposable acceptance')])[0], 0)
        code, out = gate([chk(n) for n in REQ] + [chk('PostgreSQL 16 disposable acceptance', conclusion='failure')]); self.assertEqual(code, 1); self.assertIn('PostgreSQL', out)
    def test_missing_required_check_fails_closed(self):
        for gone in REQ:
            code, out = gate([chk(n) for n in REQ if n != gone] + [OWN()]); self.assertEqual(code, 1, gone); self.assertIn(gone, out)
    def test_failed_cancelled_or_incomplete_required_checks_fail_closed(self):
        for kw in ({'conclusion': 'failure'}, {'conclusion': 'cancelled'}, {'conclusion': 'timed_out'}, {'conclusion': 'skipped'}, {'status': 'in_progress'}, {'status': 'queued'}):
            checks = [chk(n) for n in REQ]; checks[2] = chk('browser', **kw); code, out = gate(checks + [OWN()]); self.assertEqual(code, 1, kw); self.assertIn('browser', out)
    def test_only_this_workflows_own_runs_are_excluded(self):
        other = {'name': 'authorize-and-verify-source', 'status': 'in_progress', 'conclusion': None, 'details_url': 'https://github.com/o/r/actions/runs/555/job/7'}   # same name, different run
        code, out = gate([chk(n) for n in REQ] + [other]); self.assertEqual(code, 1); self.assertIn('authorize-and-verify-source', out)
        spoof = {**OWN(), 'details_url': 'https://github.com/o/r/actions/runs/100/job/7'}                                      # run 100 is the CI workflow, not ours
        self.assertEqual(gate([chk(n) for n in REQ] + [spoof])[0], 1)
    def test_unidentifiable_or_truncated_evidence_fails_closed(self):
        self.assertEqual(gate([chk(n) for n in REQ], runs={'message': 'rate limited'})[0], 1)
        self.assertEqual(gate([chk(n) for n in REQ], total=150)[0], 1)
        self.assertEqual(gate([])[0], 1)
        t = pathlib.Path(tempfile.mkdtemp()); (t / 'c.json').write_text('not json'); (t / 'r.json').write_text('{}')
        self.assertEqual(subprocess.run(['node', str(GATE), str(t / 'c.json'), str(t / 'r.json'), 'x']).returncode, 1)
    def test_required_list_matches_ci_and_workflow_uses_the_gate(self):
        self.assertIn('ci_gate.mjs', TXT); self.assertNotIn('c.length<8', TXT); self.assertIn('sparse-checkout: scripts/staging-deploy', TXT)
        self.assertEqual(TXT.count('ci_gate.mjs'), 1)
        for sha in ('"$SRC" "${{ github.sha }}"',): self.assertIn(sha, TXT)           # both the release commit and the run commit
        ci = ''.join(p.read_text() for p in (ROOT / '.github/workflows').glob('*.yml') if p.name != 'staging-deploy.yml')
        for n in ('release-package', 'd1-runtime', 'atomic-probe', 'escrow', 'container', 'browser', 'runtime', 'Local acceptance'): self.assertIn(n, ci)

@unittest.skipUnless(shutil.which('node') and shutil.which('bash') and (ROOT / 'node_modules').exists(), 'node/bash needed')
class OfflinePipeline(unittest.TestCase):
    def setUp(self):
        self.t = pathlib.Path(tempfile.mkdtemp()); t = self.t
        self.db = t / 'd1.sqlite'; c = sqlite3.connect(self.db)
        c.execute('CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at TEXT)') if False else None
        files = sorted((ROOT / 'migrations').glob('*.sql'))[:41]
        for f in files: c.executescript(f.read_text(encoding='utf-8'))
        have = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE name='schema_migrations'")}
        if not have: c.execute('CREATE TABLE schema_migrations(version TEXT PRIMARY KEY, sha256 TEXT NOT NULL)')
        cols = [r[1] for r in c.execute('PRAGMA table_info(schema_migrations)')]
        for f in files:
            if not c.execute('SELECT 1 FROM schema_migrations WHERE version=?', (f.name,)).fetchone(): c.execute('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)', (f.name, SH(f)))
        c.commit(); c.close()
        self.bundle = t / 'bundle.mjs'; self.bundle.write_text('export default {fetch(){return new Response("fake")}}\n')
        self.pin = t / 'RELEASE.pin'
        self.pin.write_text('SOURCE_COMMIT=%s\nBUNDLE_SHA256=%s\nASSET_COUNT=31\nMIGRATION_0042_SHA256=%s\nMIGRATION_0043_SHA256=%s\n' % ('a' * 40, SH(self.bundle), SH(ROOT / 'migrations/0042_location_management.sql'), SH(ROOT / 'migrations/0043_free_onboarding.sql')))
        (t / 'live').write_text('82cf3c08-aaaa-bbbb-cccc-000000000000')
        self.env = {**os.environ, 'FAKE_D1': str(self.db), 'FAKE_LOG': str(t / 'calls.log'), 'FAKE_LIVE': str(t / 'live'), 'WRANGLER_CMD': str(ROOT / 'tests/support/fake_wrangler.py'),
                    'RELEASE_PIN_FILE': str(self.pin), 'RUN_DIR': str(t / 'run'), 'SRC_DIR': str(ROOT), 'BUNDLE_FILE': str(self.bundle), 'EXPECTED_BASELINE_PREFIX': '82cf3c08',
                    'TCDC_NAMESPACE': 'c' * 32, 'TCDC_ACCESS_AUD': 'Zq9.synthetic-aud-value.0123456789', 'PROBE_BASE': 'http://127.0.0.1:9', 'CLOUDFLARE_API_TOKEN': 'synthetic-not-a-token'}
    def tearDown(self): shutil.rmtree(self.t, ignore_errors=True)
    def run_pipe(self, mode, **extra):
        return subprocess.run(['bash', str(ROOT / 'scripts/staging-deploy/run.sh')], env={**self.env, 'MODE': mode, **extra}, capture_output=True, text=True, timeout=300)
    def receipts(self): return sqlite3.connect(self.db).execute('SELECT count(*) FROM schema_migrations').fetchone()[0]
    def calls(self): return (self.t / 'calls.log').read_text() if (self.t / 'calls.log').exists() else ''
    def test_verify_only_changes_nothing_remote(self):
        r = self.run_pipe('verify-only'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.receipts(), 41); self.assertNotIn('deploy', [l.split()[0] for l in self.calls().splitlines()])
        self.assertNotIn('--file', self.calls()); self.assertTrue((self.t / 'run/BACKUP.SHA256').exists())
    def test_full_deploy_applies_0042_0043_in_order_and_accepts(self):
        r = self.run_pipe('deploy'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.receipts(), 43)
        applied = [l for l in self.calls().splitlines() if '--file' in l]; self.assertEqual(len(applied), 2)
        self.assertIn('0042_location_management', applied[0]); self.assertIn('0043_free_onboarding', applied[1])
        self.assertEqual((self.t / 'live').read_text(), '11111111-2222-3333-4444-555555555555')
        ev = (self.t / 'run/EVIDENCE.txt').read_text(); self.assertNotIn('c' * 32, ev); self.assertNotIn('Zq9.synthetic-aud-value', ev); self.assertNotIn('synthetic-not-a-token', ev)
        self.assertFalse(list((self.t / 'run').glob('**/wrangler.jsonc')), 'config with live values must not remain')
        for f in (self.t / 'run').glob('*.redacted.log'): self.assertNotIn('Zq9.synthetic-aud-value', f.read_text()); self.assertNotIn('c' * 32, f.read_text())
        self.assertIn('<redacted-aud>', (self.t / 'run/dry-run.redacted.log').read_text())
        c = sqlite3.connect(self.db); self.assertEqual(c.execute('SELECT count(*) FROM free_onboarding_policy').fetchone()[0], 1)
    def test_rerun_after_success_is_idempotent(self):
        self.assertEqual(self.run_pipe('deploy').returncode, 0)
        (self.t / 'live').write_text('82cf3c08-aaaa-bbbb-cccc-000000000000')
        shutil.rmtree(self.t / 'run'); r = self.run_pipe('deploy'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr); self.assertEqual(self.receipts(), 43)
        self.assertEqual(len([l for l in self.calls().splitlines() if '--file' in l]), 2, 'no second migration application')
    def test_unpinned_or_drifted_bundle_stops_before_any_remote_call(self):
        self.bundle.write_text('tampered'); r = self.run_pipe('deploy'); self.assertNotEqual(r.returncode, 0); self.assertIn('differs from the pin', r.stderr); self.assertEqual(self.calls(), '')
    def test_unset_pin_refuses(self):
        self.pin.write_text(self.pin.read_text().replace('a' * 40, 'UNSET')); r = self.run_pipe('verify-only'); self.assertNotEqual(r.returncode, 0); self.assertEqual(self.calls(), '')
    def test_wrong_baseline_stops(self):
        (self.t / 'live').write_text('deadbeef-0000'); r = self.run_pipe('deploy'); self.assertNotEqual(r.returncode, 0); self.assertEqual(self.receipts(), 41)
    def test_wrong_account_stops(self):
        shim = self.t / 'wr.sh'; shim.write_text('#!/bin/bash\nif [ "$1" = whoami ]; then echo "Account ID | 0000"; exit 0; fi\nexec %s "$@"\n' % (ROOT / 'tests/support/fake_wrangler.py')); shim.chmod(0o755)
        r = self.run_pipe('verify-only', WRANGLER_CMD=str(shim)); self.assertNotEqual(r.returncode, 0); self.assertIn('staging account', r.stderr)
    def test_receipt_drift_stops_before_backup(self):
        c = sqlite3.connect(self.db); c.execute("UPDATE schema_migrations SET sha256='0'*64 WHERE version LIKE '0010%'".replace("'0'*64", "'" + '0' * 64 + "'")); c.commit()
        r = self.run_pipe('deploy'); self.assertNotEqual(r.returncode, 0); self.assertFalse((self.t / 'run/BACKUP.SHA256').exists()); self.assertEqual(self.receipts(), 41)
    def test_corrupt_backup_blocks_migration(self):
        r = self.run_pipe('deploy', FAKE_FAIL='corrupt-export'); self.assertNotEqual(r.returncode, 0); self.assertEqual(self.receipts(), 41); self.assertNotIn('--file', self.calls())
    def test_migration_failure_never_deploys(self):
        r = self.run_pipe('deploy', FAKE_FAIL='0043'); self.assertNotEqual(r.returncode, 0)
        self.assertNotIn('deploy', [l.split()[0] for l in self.calls().splitlines()]); self.assertEqual(self.receipts(), 42)
if __name__ == '__main__': unittest.main()
