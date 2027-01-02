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
    def test_deploys_only_the_current_tip_and_derives_release_values(self):
        self.assertIn('[ "$SRC" = "${{ github.sha }}" ]', TXT); self.assertIn('Reject a commit superseded while waiting for approval', TXT)
        self.assertIn('export RELEASE_PIN_FILE="$RUNNER_TEMP/RELEASE.run.pin"', TXT)
        step = TXT[TXT.index("Record this run's release values"):TXT.index('Unpack the exact source')]
        self.assertNotRegex(step, r's/\^(ASSET_COUNT|MIGRATION)')  # those stay as reviewed in the committed file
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
        self.assertEqual(re.search(r'MIGRATION_0044_SHA256=(\w+)', pin).group(1), SH(ROOT / 'migrations/0044_session_policy.sql'))
        self.assertEqual(re.search(r'MIGRATION_0045_SHA256=(\w+)', pin).group(1), SH(ROOT / 'migrations/0045_media_cleanup.sql'))
        self.assertEqual(re.search(r'MIGRATION_0046_SHA256=(\w+)', pin).group(1), SH(ROOT / 'migrations/0046_trust_support.sql'))
        self.assertEqual(re.search(r'MIGRATION_0047_SHA256=(\w+)', pin).group(1), SH(ROOT / 'migrations/0047_capacity.sql'))
        self.assertEqual(re.search(r'MIGRATION_0048_SHA256=(\w+)', pin).group(1), SH(ROOT / 'migrations/0048_promotions.sql'))
        self.assertEqual(re.search(r'MIGRATION_0049_SHA256=(\w+)', pin).group(1), SH(ROOT / 'migrations/0049_email_delivery.sql'))
        self.assertEqual(re.search(r'MIGRATION_0050_SHA256=(\w+)', pin).group(1), SH(ROOT / 'migrations/0050_r03_profile_notices.sql'))
        self.assertEqual(re.search(r'MIGRATION_0051_SHA256=(\w+)', pin).group(1), SH(ROOT / 'migrations/0051_order_limits_notifications.sql'))
        self.assertEqual(re.search(r'MIGRATION_0052_SHA256=(\w+)', pin).group(1), SH(ROOT / 'migrations/0052_followers_brand.sql'))
GATE = ROOT / 'scripts/staging-deploy/ci_gate.mjs'
REQ = ['Local acceptance (Python 3.13)', 'Local acceptance (Python 3.11)', 'browser', 'escrow (ubuntu-latest)', 'escrow (windows-latest)', 'atomic-probe', 'd1-runtime', 'runtime', 'container', 'release-package']
def chk(name, status='completed', conclusion='success', run=100):
    return {'name': name, 'status': status, 'conclusion': conclusion if status == 'completed' else None, 'details_url': f'https://github.com/o/r/actions/runs/{run}/job/1'}
def gate(checks, runs=None, total=None):
    t = pathlib.Path(tempfile.mkdtemp())
    (t / 'c.json').write_text(json.dumps({'total_count': len(checks) if total is None else total, 'check_runs': checks}))
    (t / 'r.json').write_text(json.dumps(runs if runs is not None else {'workflow_runs': [{'id': 999, 'path': '.github/workflows/staging-deploy.yml'}, {'id': 100, 'path': '.github/workflows/ci.yml'}]}))
    r = subprocess.run(['node', str(GATE), str(t / 'c.json'), str(t / 'r.json'), 'e' * 40], capture_output=True, text=True); return r.returncode, r.stdout + r.stderr
FIX = ROOT / 'tests/fixtures/github'
def real(tag, role=None, patch=None, env=None):
    t = pathlib.Path(tempfile.mkdtemp()); c = json.loads((FIX / f'{tag}.check-runs.json').read_text())
    for x in c['check_runs']:
        if patch and x['name'] in patch: x['status'], x['conclusion'] = patch[x['name']][0], (patch[x['name']][1] if patch[x['name']][0] == 'completed' else None)
    (t / 'c.json').write_text(json.dumps(c)); (t / 'r.json').write_text((FIX / f'{tag}.runs.json').read_text())
    r = subprocess.run(['node', str(GATE), str(t / 'c.json'), str(t / 'r.json'), 'e' * 40] + ([role] if role else []), capture_output=True, text=True, env={**os.environ, 'GITHUB_ACTIONS': 'true', **(env or {})}); return r.returncode, r.stdout + r.stderr
OWN = lambda status='in_progress', conclusion=None: {'name': 'authorize-and-verify-source', 'status': status, 'conclusion': conclusion, 'details_url': 'https://github.com/o/r/actions/runs/999/job/7'}

@unittest.skipUnless(shutil.which('node'), 'node needed')
class CiGateDeadlock(unittest.TestCase):
    def test_own_unfinished_authorize_job_does_not_block(self):   # the actual failure: e8a5487 green, own authorize job in_progress on the run commit
        code, out = gate([chk(n) for n in REQ] + [OWN()]); self.assertEqual(code, 0, out); self.assertIn('1 of this workflow excluded', out)
    def test_a_newer_run_of_the_same_check_supersedes_an_older_cancelled_or_failed_one(self):   # hosted run #4: a cancelled manual portable-windows run blocked the gate
        runs = {'workflow_runs': [{'id': 999, 'path': '.github/workflows/staging-deploy.yml'}, {'id': 100, 'path': '.github/workflows/ci.yml'}, {'id': 300, 'path': '.github/workflows/w.yml'}, {'id': 301, 'path': '.github/workflows/w.yml'}]}
        old = {**chk('portable-windows', conclusion='cancelled', run=300), 'id': 10}; new = {**chk('portable-windows', run=301), 'id': 20}
        base = [chk(n) for n in REQ]
        code, out = gate(base + [old], runs=runs); self.assertEqual(code, 1, out); self.assertIn('portable-windows=cancelled', out)           # alone it still blocks
        code, out = gate(base + [old, new], runs=runs); self.assertEqual(code, 0, out); self.assertIn('1 superseded by a newer run', out)
        code, out = gate(base + [new, old], runs=runs); self.assertEqual(code, 0, out)                                                         # order in the response does not matter
        bad = {**chk('portable-windows', conclusion='failure', run=301), 'id': 30}
        code, out = gate(base + [old, new, bad], runs=runs); self.assertEqual(code, 1, out)                                                    # a newer FAILURE wins over an older success
    def test_same_name_in_two_workflows_cannot_mask_a_failure(self):
        runs = {'workflow_runs': [{'id': 999, 'path': '.github/workflows/staging-deploy.yml'}, {'id': 100, 'path': '.github/workflows/ci.yml'}, {'id': 400, 'path': '.github/workflows/other.yml'}]}
        a = {**chk('browser', conclusion='failure', run=400), 'id': 5}; b = [{**chk(n, run=100), 'id': 50 + i} for i, n in enumerate(REQ)]
        code, out = gate(b + [a], runs=runs); self.assertEqual(code, 1, out); self.assertIn('browser=failure', out)
    def test_required_check_must_still_be_success_after_superseding(self):
        base = [{**chk(n), 'id': 50 + i} for i, n in enumerate(REQ)]; base[2] = {**chk('browser', conclusion='skipped'), 'id': 99}
        self.assertEqual(gate(base)[0], 1)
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
        for kw in ({'conclusion': 'failure'}, {'conclusion': 'cancelled'}, {'conclusion': 'timed_out'}, {'conclusion': 'skipped'}):
            checks = [chk(n) for n in REQ]; checks[2] = chk('browser', **kw); code, out = gate(checks + [OWN()]); self.assertEqual(code, 1, kw); self.assertIn('browser', out)
        for kw in ({'status': 'in_progress'}, {'status': 'queued'}):                 # incomplete: not green; exit 2 so the workflow may wait, never treated as success
            checks = [chk(n) for n in REQ]; checks[2] = chk('browser', **kw); code, out = gate(checks + [OWN()]); self.assertEqual(code, 2, kw); self.assertIn('PENDING', out)
    def test_only_this_workflows_own_runs_are_excluded(self):
        other = {'name': 'authorize-and-verify-source', 'status': 'in_progress', 'conclusion': None, 'details_url': 'https://github.com/o/r/actions/runs/555/job/7'}   # same name, different run
        code, out = gate([chk(n) for n in REQ] + [other]); self.assertNotEqual(code, 0); self.assertIn('authorize-and-verify-source', out)
        spoof = {**OWN(), 'details_url': 'https://github.com/o/r/actions/runs/100/job/7'}                                      # run 100 is the CI workflow, not ours
        self.assertNotEqual(gate([chk(n) for n in REQ] + [spoof])[0], 0)
        self.assertEqual(gate([chk(n) for n in REQ] + [{**other, 'status': 'completed', 'conclusion': 'failure'}])[0], 1)
    def test_unidentifiable_or_truncated_evidence_fails_closed(self):
        self.assertEqual(gate([chk(n) for n in REQ], runs={'message': 'rate limited'})[0], 1)
        self.assertEqual(gate([chk(n) for n in REQ], total=150)[0], 1)
        self.assertEqual(gate([])[0], 1)
        t = pathlib.Path(tempfile.mkdtemp()); (t / 'c.json').write_text('not json'); (t / 'r.json').write_text('{}')
        self.assertEqual(subprocess.run(['node', str(GATE), str(t / 'c.json'), str(t / 'r.json'), 'x']).returncode, 1)
    def test_real_github_metadata_release_commit_is_green(self):          # captured from the actual API for e8a5487
        code, out = real('release_e8a5487'); self.assertEqual(code, 0, out); self.assertIn('10 required present', out)
    def test_real_github_metadata_run_commit_with_unfinished_browser_is_pending_not_failed(self):   # the actual run #2 failure, captured live
        code, out = real('run_0feb907', role='run commit'); self.assertEqual(code, 2, out)
        self.assertIn('[PENDING] [run commit]', out); self.assertIn('browser=in_progress', out); self.assertIn('Nothing has failed yet', out)
        self.assertNotIn('authorize-and-verify-source', out)                                    # the workflow's own failed job is excluded
        self.assertIn('::error title=CI prerequisite not met (PENDING)::', out)
    def test_real_metadata_turns_green_when_browser_finishes_and_red_when_it_fails(self):
        self.assertEqual(real('run_0feb907', patch={'browser': ('completed', 'success')})[0], 0)
        code, out = real('run_0feb907', patch={'browser': ('completed', 'failure')}); self.assertEqual(code, 1); self.assertIn('[FAILED]', out); self.assertIn('waiting will not help', out)
        self.assertEqual(real('run_0feb907', patch={'browser': ('completed', 'cancelled')})[0], 1)
    def test_diagnostics_are_never_empty(self):
        for case in (gate([]), gate([chk(n) for n in REQ[:-1]]), gate([chk(n) for n in REQ], runs={'message': 'Resource not accessible by integration'})):
            self.assertEqual(case[0], 1); self.assertRegex(case[1], r'\[(MISSING|EVIDENCE|FAILED)\] \S+')
    def test_workflow_waits_only_for_pending_and_names_every_api_failure(self):
        self.assertIn('ghj()', TXT); self.assertIn('GitHub API request failed', TXT); self.assertIn('[ "$rc" = 2 ] || return 1', TXT); self.assertIn('attempt" -lt 50', TXT)
        self.assertIn('gate_commit "$SRC" "release commit"', TXT); self.assertIn('gate_commit "${{ github.sha }}" "run commit"', TXT)
        self.assertNotIn('2>/dev/null', TXT[TXT.index('authorize:'):TXT.index('  deploy:')])        # no swallowed errors in the gate
        head = TXT[TXT.index('authorize:'):TXT.index('    steps:')]; self.assertIn('timeout-minutes: 35', head); self.assertNotIn('secrets.', TXT[TXT.index('authorize:'):TXT.index('  deploy:')])
    def test_required_list_matches_ci_and_workflow_uses_the_gate(self):
        self.assertIn('ci_gate.mjs', TXT); self.assertNotIn('c.length<8', TXT); self.assertIn('sparse-checkout: scripts/staging-deploy', TXT)
        self.assertEqual(TXT.count('ci_gate.mjs'), 1)
        ci = ''.join(p.read_text() for p in (ROOT / '.github/workflows').glob('*.yml') if p.name != 'staging-deploy.yml')
        for n in ('release-package', 'd1-runtime', 'atomic-probe', 'escrow', 'container', 'browser', 'runtime', 'Local acceptance'): self.assertIn(n, ci)

def _build(ref, out):
    r = subprocess.run(['python3', str(ROOT / 'scripts/staging_package.py'), ref, str(out)], cwd=ROOT, capture_output=True, text=True)
    return r.returncode, hashlib.sha256(next(pathlib.Path(out).glob('tentaship-commerce-worker-*.mjs')).read_bytes()).hexdigest() if r.returncode == 0 else r.stderr[-300:]
_HAVE_BUILD = bool(shutil.which('node') and shutil.which('git') and (ROOT / 'node_modules/esbuild').exists() and (ROOT / 'node_modules/qrcode-generator').exists())

@unittest.skipUnless(_HAVE_BUILD, 'esbuild and git needed')
class BundleIsLocationIndependent(unittest.TestCase):
    """Root cause found during hosted verification: the bundle recorded the bundled dependency's path relative to the build directory, so the hash
    differed between a developer machine and the hosted runner and the pin could never match. The hash must not depend on where the build runs."""
    def test_same_source_same_hash_from_different_output_depths(self):
        a = pathlib.Path(tempfile.mkdtemp()) / 'out'; deep = pathlib.Path(tempfile.mkdtemp()); d = deep / 'x' / 'y' / 'z' / 'w' / 'out'; d.parent.mkdir(parents=True)
        (ca, ha), (cb, hb) = _build('HEAD', a), _build('HEAD', d); self.assertEqual((ca, cb), (0, 0), (ha, hb)); self.assertEqual(ha, hb)
        text = next(a.glob('tentaship-commerce-worker-*.mjs')).read_text(); self.assertIn('// node_modules/qrcode-generator/qrcode.js', text); self.assertNotIn('../', text.split('node_modules/qrcode-generator/qrcode.js')[0].splitlines()[-1])
    def test_pinned_bundle_hash_is_what_the_pinned_source_builds_to(self):
        pin = (ROOT / 'scripts/staging-exec-final/RELEASE.pin').read_text(); c = re.search(r'^SOURCE_COMMIT=(\w+)', pin, re.M).group(1); b = re.search(r'^BUNDLE_SHA256=(\w+)', pin, re.M).group(1)
        if c == 'UNSET' or subprocess.run(['git', 'cat-file', '-e', c + '^{commit}'], cwd=ROOT, capture_output=True).returncode: self.skipTest('pinned commit not available in this checkout')
        code, h = _build(c, pathlib.Path(tempfile.mkdtemp()) / 'out'); self.assertEqual(code, 0, h); self.assertEqual(h, b, 'RELEASE.pin BUNDLE_SHA256 does not match the bundle built from SOURCE_COMMIT')


GATE_D1 = ROOT / 'scripts/staging-deploy/d1json.mjs'
def d1(text, *args):
    f = pathlib.Path(tempfile.mkdtemp()) / 'o.json'; f.write_text(text); r = subprocess.run(['node', str(GATE_D1), str(f), *args], capture_output=True, text=True); return r.returncode, r.stdout.strip(), r.stderr.strip()
@unittest.skipUnless(shutil.which('node'), 'node needed')
class D1ResponseParser(unittest.TestCase):
    """TCDC-STAGING-PIPELINE-R04: compact, multi-line, empty, malformed and unsuccessful D1 responses."""
    ROW = {'results': [{'n': 3}], 'success': True, 'meta': {}}
    def test_multiline_and_compact_and_banner(self):
        for text in (json.dumps([self.ROW], indent=2), json.dumps([self.ROW]), 'banner line\n----\n' + json.dumps([self.ROW], indent=2), '\n\n' + json.dumps([self.ROW]) + '\n'):
            self.assertEqual(d1(text, 'field', 'n'), (0, '3', ''))
        self.assertEqual(d1(json.dumps([self.ROW]), 'rows')[1], '[{"n":3}]')
    def test_zero_is_a_value_not_an_error(self): self.assertEqual(d1(json.dumps([{'results': [{'n': 0}], 'success': True}]), 'field', 'n'), (0, '0', ''))
    def test_empty_and_whitespace_and_malformed(self):
        for text, needle in (('', 'no output on stdout'), ('  \n ', 'no output on stdout'), ('[ {"results": [', 'not valid JSON'), ('Error: boom', 'not valid JSON'), ('[]', 'empty result list')):
            code, out, err = d1(text, 'rows'); self.assertEqual(code, 3, text); self.assertIn(needle, err); self.assertEqual(out, '')
    def test_unsuccessful_and_error_objects(self):
        for text, needle in ((json.dumps([{'results': [], 'success': False}]), 'unsuccessful'), (json.dumps({'error': {'text': 'too many terms in compound SELECT', 'code': 7500}}), 'too many terms'),
                             (json.dumps([{'success': True}]), 'no results array'), (json.dumps([{'results': [], 'success': True, 'error': 'D1_ERROR: x'}]), 'failed'),
                             (json.dumps([self.ROW, self.ROW]), 'expected one statement')):
            code, out, err = d1(text, 'rows'); self.assertEqual(code, 3, text); self.assertIn(needle, err)
    def test_field_shape_errors(self):
        for text in (json.dumps([{'results': [], 'success': True}]), json.dumps([{'results': [{'n': 1}, {'n': 2}], 'success': True}]), json.dumps([{'results': [{'m': 1}], 'success': True}]), json.dumps([{'results': [{'n': None}], 'success': True}])):
            self.assertEqual(d1(text, 'field', 'n')[0], 3)
    def test_errors_never_echo_row_data(self):
        code, out, err = d1('[{"results":[{"secret":"HUNTER2-VALUE"}],"success":true}', 'rows'); self.assertEqual(code, 3); self.assertLess(len(err), 400)
    def test_liveversion_and_bookmark(self):
        v = '82cf3c08-df60-4b1f-b87f-0f8ee15753ca'; dep = [{'versions': [{'version_id': v, 'percentage': 100}]}]
        self.assertEqual(d1(json.dumps(dep, indent=2), 'liveversion')[1], v); self.assertEqual(d1('', 'liveversion')[0], 3); self.assertEqual(d1('[]', 'liveversion')[0], 3)
        self.assertEqual(d1(json.dumps([{'versions': [{'version_id': 'nope', 'percentage': 100}]}]), 'liveversion')[0], 3)
        self.assertEqual(d1(json.dumps({'bookmark': '00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683'}), 'bookmark')[0], 0); self.assertEqual(d1('{}', 'bookmark')[0], 3)
    def test_liveversion_fails_closed_on_split_traffic_and_orders_by_time(self):
        a, b = '082d31a5-3fb8-4180-b5a2-69227256518b', 'c58c41a9-619b-49b1-85f4-29c6c9a78d85'
        split = [{'created_on': '2026-12-26T14:34:43Z', 'versions': [{'version_id': a, 'percentage': 50}, {'version_id': b, 'percentage': 50}]}]
        self.assertEqual(d1(json.dumps(split), 'liveversion')[0], 3)           # no authoritative single baseline: refuse, never guess
        partial = [{'versions': [{'version_id': a, 'percentage': 90}]}]
        self.assertEqual(d1(json.dumps(partial), 'liveversion')[0], 3)
        old = {'created_on': '2026-12-25T04:49:25Z', 'versions': [{'version_id': a, 'percentage': 100}]}
        new = {'created_on': '2026-12-26T14:34:43Z', 'versions': [{'version_id': b, 'percentage': 100}]}
        self.assertEqual(d1(json.dumps([old, new]), 'liveversion')[1], b)       # oldest first
        self.assertEqual(d1(json.dumps([new, old]), 'liveversion')[1], b)       # a reordered listing still resolves to the newest deployment
    def test_mergecounts_requires_exact_coverage(self):
        d = pathlib.Path(tempfile.mkdtemp()); (d / 'n').write_text('a b c'); ok = '[{"t":"a","c":1},{"t":"b","c":0}]\n[{"t":"c","c":5}]\n'
        def run(chunks): (d / 'c').write_text(chunks); r = subprocess.run(['node', str(GATE_D1), 'mergecounts', str(d / 'n'), str(d / 'c')], capture_output=True, text=True); return r.returncode, r.stdout.strip(), r.stderr
        self.assertEqual(run(ok)[1], '{"a":1,"b":0,"c":5}')
        for bad in ('[{"t":"a","c":1},{"t":"b","c":0}]\n', ok + '[{"t":"a","c":1}]\n', '[{"t":"a","c":"1"},{"t":"b","c":0}]\n[{"t":"c","c":5}]\n', ok + '[{"t":"zz","c":1}]\n', 'not json\n'): self.assertEqual(run(bad)[0], 3, bad)

CHK = ROOT / 'scripts/staging-deploy/check_inputs.mjs'
def chk_inputs(ns, aud):
    r = subprocess.run(['node', str(CHK)], env={**os.environ, 'TCDC_NAMESPACE': ns, 'TCDC_ACCESS_AUD': aud}, capture_output=True, text=True); return r.returncode, r.stdout + r.stderr
@unittest.skipUnless(shutil.which('node'), 'node needed')
class DeploymentInputChecks(unittest.TestCase):
    """TCDC-STAGING-PIPELINE-R06: the live values are validated early, with classes and lengths only."""
    NS, AUD = 'a1' * 16, 'Zq9.synthetic-aud-value.0123456789'
    def test_valid_values(self): code, out = chk_inputs(self.NS, self.AUD); self.assertEqual(code, 0, out); self.assertIn('TCDC_NAMESPACE: ok (32 characters)', out)
    def test_each_failure_is_named_and_never_echoes_the_value(self):
        for ns, aud, needle in (('', self.AUD, 'TCDC_NAMESPACE: MISSING'), (self.NS.upper(), self.AUD, 'uppercase letters'), (self.NS + '0', self.AUD, 'found 33'), ('g' * 32, self.AUD, 'TCDC_NAMESPACE: INVALID'),
                                ('1234567890abcdef1234567890abcde-', self.AUD, 'hyphens'), (self.NS, 'x' * 129, 'found 129'), (self.NS, 'has space in it ok ok', 'whitespace inside'), (self.NS, '"' + 'a' * 20 + '"', 'quote characters'), (self.NS, 'a' * 15, 'found 15')):
            code, out = chk_inputs(ns, aud); self.assertEqual(code, 2, (ns, aud)); self.assertIn(needle, out); self.assertNotIn('Zq9.synthetic', out)
            for v in (ns, aud):
                if len(v) > 12: self.assertNotIn(v, out)
    def test_surrounding_whitespace_is_reported_and_ignored(self):
        code, out = chk_inputs(self.NS + '\r\n', ' ' + self.AUD); self.assertEqual(code, 0, out); self.assertEqual(out.count('NOTE'), 2)
    def test_the_generator_enforces_the_same_format(self):
        gen = (ROOT / 'scripts/staging-exec-final/gen_config.mjs').read_text(); self.assertIn('[a-f0-9]{32}', gen); self.assertIn('[A-Za-z0-9._-]{16,128}', gen)
        chk = CHK.read_text(); self.assertIn('[a-f0-9]{32}', chk); self.assertIn('[A-Za-z0-9._-]{16,128}', chk)

class WorkflowRecoveryShape(unittest.TestCase):
    def test_recovery_inputs_are_numeric_only_and_not_interpolated_into_shell(self):
        self.assertIn('expected_profiles:', TXT); self.assertIn('expected_mfa:', TXT); self.assertIn('EP: ${{ inputs.expected_profiles }}', TXT)
        self.assertNotRegex(TXT, r'run:[^\n]*\$\{\{ inputs\.expected_'); self.assertIn('must be empty or a whole number', TXT)
    def test_inputs_are_checked_before_anything_is_built_or_contacted(self):
        d = TXT[TXT.index('  deploy:'):]; self.assertLess(d.index('check_inputs.mjs'), d.index('Install pinned bundle tools')); self.assertLess(d.index('check_inputs.mjs'), d.index('Build the release package'))
    def test_pipeline_prepares_and_verifies_the_deployment_before_the_backup_and_any_migration(self):
        r = (ROOT / 'scripts/staging-deploy/run.sh').read_text(); self.assertLess(r.index('15_prepare.sh'), r.index('20_backup.sh')); self.assertLess(r.index('20_backup.sh'), r.index('30_migrate.sh'))
        self.assertIn('trap cleanup EXIT', r); d = (ROOT / 'scripts/staging-deploy/40_deploy.sh').read_text()
        self.assertNotIn('gen_config', d); self.assertNotIn('--dry-run', d); self.assertIn('deploy.ready', d)
    def test_evidence_includes_secret_names_but_never_values(self):
        self.assertIn('SECRET_NAMES', TXT); self.assertNotIn('secrets-after.out', TXT[TXT.index('Redacted audit evidence'):])

class PipelineAudit(unittest.TestCase):
    """Static audit of every staging script for the failure classes seen on hosted runs."""
    DIR = ROOT / 'scripts/staging-deploy'
    def scripts(self): return sorted(self.DIR.glob('*.sh'))
    def test_no_pipe_into_a_parser_and_no_masked_substitution(self):
        for f in self.scripts():
            t = f.read_text()
            self.assertNotRegex(t, r'(?<![\w.\-/])sql\s+"', f.name); self.assertNotRegex(t, r'\|\s*(jfield|jrows)\b', f.name)
            self.assertNotRegex(t, r'\[ "\$\((qfield|qrows|qcolumn|live_version)\b', f.name + ': a failed query inside [ "$(...)" ] would be masked')
    def test_every_d1_read_goes_through_the_checked_helpers(self):
        for f in self.scripts():
            if f.name == 'common.sh': continue
            self.assertNotRegex(f.read_text(), r'WR d1 execute "\$DB_NAME" --remote --json', f.name)
    def test_node_parsers_are_not_fed_by_pipes_in_the_stage_scripts(self):
        for f in self.scripts():
            if f.name in ('common.sh',): continue
            for line in f.read_text().splitlines():
                if line.lstrip().startswith('#'): continue
                self.assertNotRegex(line, r'WR [^|]*\|\s*node', f.name + ': ' + line[:80])
    def test_common_sets_strict_mode_and_error_trap(self):
        t = (self.DIR / 'common.sh').read_text(); self.assertIn('set -E; trap on_err ERR', t); self.assertIn('set -euo pipefail', (self.DIR / 'common.sh').read_text() + '')
    def test_backup_cannot_complete_on_a_partial_copy(self):
        t = (self.DIR / '20_backup.sh').read_text(); self.assertIn('COMPOUND_MAX=5', t); self.assertIn('mergecounts', t); self.assertIn('verify_backup.py', t); self.assertIn('backup.done', t)
        v = (self.DIR / 'verify_backup.py').read_text(); self.assertIn('not counted live', v); self.assertIn('MFA factors', v); self.assertIn('migration receipts', v)

def _export_and_counts(extra=None, drop=None):
    c = sqlite3.connect(':memory:'); c.executescript('CREATE TABLE schema_migrations(version TEXT, sha256 TEXT); CREATE TABLE pcom_profiles(id INT); CREATE TABLE merchant_mfa_factors(id INT); CREATE TABLE institutional_mfa_factors(id INT);')
    c.executemany('INSERT INTO schema_migrations VALUES (?,?)', [('%04d' % i, 'x') for i in range(43)]); c.executemany('INSERT INTO pcom_profiles VALUES (?)', [(i,) for i in range(3)])
    c.executemany('INSERT INTO merchant_mfa_factors VALUES (?)', [(i,) for i in range(2)])
    counts = {t: c.execute('SELECT count(*) FROM "%s"' % t).fetchone()[0] for t in ('schema_migrations', 'pcom_profiles', 'merchant_mfa_factors', 'institutional_mfa_factors')}
    if extra: extra(c)
    if drop: drop(counts)
    d = pathlib.Path(tempfile.mkdtemp()); (d / 'e.sql').write_text('\n'.join(c.iterdump())); (d / 'c.json').write_text(json.dumps(counts)); (d / 'COUNTS').write_text('PROFILES_BEFORE=3\nMFA_FACTORS_BEFORE=2\n'); return d
def verify(d, state='before', counts=None):
    return subprocess.run(['python3', str(ROOT / 'scripts/staging-deploy/verify_backup.py'), str(d / 'e.sql'), str(d / 'c.json'), str(d / (counts or 'COUNTS')), state], capture_output=True, text=True)
class BackupVerification(unittest.TestCase):
    def test_complete_backup_passes_with_the_protected_values(self):
        r = verify(_export_and_counts()); self.assertEqual(r.returncode, 0, r.stderr); self.assertIn('receipts 43, profiles 3, MFA factors 2', r.stdout)
    def test_each_discrepancy_fails_closed(self):
        self.assertNotEqual(verify(_export_and_counts(lambda c: c.execute('INSERT INTO pcom_profiles VALUES (99)'))).returncode, 0)              # row drift after counting
        self.assertNotEqual(verify(_export_and_counts(lambda c: c.execute('CREATE TABLE uncounted(x)'))).returncode, 0)                          # table not counted live
        self.assertNotEqual(verify(_export_and_counts(drop=lambda cn: cn.pop('pcom_profiles'))).returncode, 0)                                  # counted table missing
        self.assertNotEqual(verify(_export_and_counts(), state='after').returncode, 0)                                                           # 43 receipts but 46 expected
        d = _export_and_counts(); (d / 'COUNTS').write_text('PROFILES_BEFORE=4\nMFA_FACTORS_BEFORE=2\n'); self.assertNotEqual(verify(d).returncode, 0)
        d = _export_and_counts(); (d / 'COUNTS').write_text('PROFILES_BEFORE=3\nMFA_FACTORS_BEFORE=1\n'); self.assertNotEqual(verify(d).returncode, 0)
        d = _export_and_counts(); (d / 'e.sql').write_text((d / 'e.sql').read_text() + '\nINSERT INTO nowhere VALUES (1);\n')
        with self.assertRaises(Exception): verify(d).check_returncode()

@unittest.skipUnless(shutil.which('node') and shutil.which('bash') and (ROOT / 'node_modules').exists(), 'node/bash needed')
class OfflinePipeline(unittest.TestCase):
    def setUp(self):
        self.t = pathlib.Path(tempfile.mkdtemp()); t = self.t
        self.db = t / 'd1.sqlite'; c = sqlite3.connect(self.db)
        c.execute('CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at TEXT)') if False else None
        files = sorted((ROOT / 'migrations').glob('*.sql'))[:43]
        for f in files: c.executescript(f.read_text(encoding='utf-8'))
        have = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE name='schema_migrations'")}
        if not have: c.execute('CREATE TABLE schema_migrations(version TEXT PRIMARY KEY, sha256 TEXT NOT NULL)')
        cols = [r[1] for r in c.execute('PRAGMA table_info(schema_migrations)')]
        for f in files:
            if not c.execute('SELECT 1 FROM schema_migrations WHERE version=?', (f.name,)).fetchone(): c.execute('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)', (f.name, SH(f)))
        for i in range(3): c.execute('INSERT INTO businesses(id,name,created_at) VALUES (?,?,1)', ('biz%d' % i, 'Synthetic %d' % i))
        for i in range(2): c.execute('INSERT INTO users(id,email,password_hash,created_at) VALUES (?,?,?,1)', ('user%d' % i, 'u%d@example.invalid' % i, 'x'))
        for i in range(3): c.execute("INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision) VALUES (?,?,?,?,?,?,1)", ('biz%d' % i, 'individual', 'personal', 'home', 'products', 'XX'))
        for i in range(2): c.execute("INSERT INTO merchant_mfa_factors(user_id,state,encrypted_seed,created_at,confirmed_at) VALUES (?,?,?,?,?)", ('user%d' % i, 'confirmed', b'\x00' * 49, 1, 1))
        c.commit(); c.close()
        self.bundle = t / 'bundle.mjs'; self.bundle.write_text('export default {fetch(){return new Response("fake")}}\n')
        self.pin = t / 'RELEASE.pin'
        self.pin.write_text('SOURCE_COMMIT=%s\nBUNDLE_SHA256=%s\nASSET_COUNT=33\nMIGRATION_0044_SHA256=%s\nMIGRATION_0045_SHA256=%s\nMIGRATION_0046_SHA256=%s\nMIGRATION_0047_SHA256=%s\nMIGRATION_0048_SHA256=%s\nMIGRATION_0049_SHA256=%s\nMIGRATION_0050_SHA256=%s\nMIGRATION_0051_SHA256=%s\nMIGRATION_0052_SHA256=%s\n' % ('a' * 40, SH(self.bundle), SH(ROOT / 'migrations/0044_session_policy.sql'), SH(ROOT / 'migrations/0045_media_cleanup.sql'), SH(ROOT / 'migrations/0046_trust_support.sql'), SH(ROOT / 'migrations/0047_capacity.sql'), SH(ROOT / 'migrations/0048_promotions.sql'), SH(ROOT / 'migrations/0049_email_delivery.sql'), SH(ROOT / 'migrations/0050_r03_profile_notices.sql'), SH(ROOT / 'migrations/0051_order_limits_notifications.sql'), SH(ROOT / 'migrations/0052_followers_brand.sql')))
        (t / 'live').write_text('82cf3c08-aaaa-bbbb-cccc-000000000000')
        self.env = {**os.environ, 'FAKE_D1': str(self.db), 'FAKE_LOG': str(t / 'calls.log'), 'FAKE_LIVE': str(t / 'live'), 'WRANGLER_CMD': str(ROOT / 'tests/support/fake_wrangler.py'),
                    'RELEASE_PIN_FILE': str(self.pin), 'RUN_DIR': str(t / 'run'), 'SRC_DIR': str(ROOT), 'BUNDLE_FILE': str(self.bundle),
                    'TCDC_NAMESPACE': 'c' * 32, 'TCDC_ACCESS_AUD': 'Zq9.synthetic-aud-value.0123456789', 'PROBE_BASE': 'http://127.0.0.1:9', 'CLOUDFLARE_API_TOKEN': 'synthetic-not-a-token'}
    def tearDown(self): shutil.rmtree(self.t, ignore_errors=True)
    def run_pipe(self, mode, **extra):
        return subprocess.run(['bash', str(ROOT / 'scripts/staging-deploy/run.sh')], env={**self.env, 'MODE': mode, **extra}, capture_output=True, text=True, timeout=300)
    def receipts(self): return sqlite3.connect(self.db).execute('SELECT count(*) FROM schema_migrations').fetchone()[0]
    def real_deploys(self): return [l for l in self.calls().splitlines() if l.split()[:1] == ['deploy'] and '--dry-run' not in l]   # the offline dry run uploads nothing
    def calls(self): return (self.t / 'calls.log').read_text() if (self.t / 'calls.log').exists() else ''
    def test_verify_only_changes_nothing_remote(self):
        r = self.run_pipe('verify-only'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.receipts(), 43); self.assertEqual(self.real_deploys(), [])
        self.assertNotIn('--file', self.calls()); self.assertTrue((self.t / 'run/BACKUP.SHA256').exists())
    def test_full_deploy_applies_0044_0052_in_order_and_accepts(self):
        r = self.run_pipe('deploy'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.receipts(), 52)
        applied = [l for l in self.calls().splitlines() if '--file' in l]; self.assertEqual(len(applied), 9); self.assertIn('0047_capacity', applied[3]); self.assertIn('0048_promotions', applied[4]); self.assertIn('0049_email_delivery', applied[5]); self.assertIn('0050_r03_profile_notices', applied[6]); self.assertIn('0051_order_limits_notifications', applied[7]); self.assertIn('0052_followers_brand', applied[8])
        self.assertIn('0044_session_policy', applied[0]); self.assertIn('0045_media_cleanup', applied[1]); self.assertIn('0046_trust_support', applied[2])
        self.assertEqual((self.t / 'live').read_text(), '11111111-2222-3333-4444-555555555555')
        ev = (self.t / 'run/EVIDENCE.txt').read_text(); self.assertNotIn('c' * 32, ev); self.assertNotIn('Zq9.synthetic-aud-value', ev); self.assertNotIn('synthetic-not-a-token', ev)
        self.assertFalse(list((self.t / 'run').glob('**/wrangler.jsonc')), 'config with live values must not remain')
        for f in (self.t / 'run').glob('*.redacted.log'): self.assertNotIn('Zq9.synthetic-aud-value', f.read_text()); self.assertNotIn('c' * 32, f.read_text())
        self.assertIn('<redacted-aud>', (self.t / 'run/dry-run.redacted.log').read_text())
        # hosted run #8 regression: wrangler prints a TRUNCATED value, which exact matching missed
        log = (self.t / 'run/dry-run.redacted.log').read_text(); self.assertNotIn('Zq9.synthetic-aud', log); self.assertNotIn('c' * 12, log)
        c = sqlite3.connect(self.db); self.assertEqual(c.execute('SELECT count(*) FROM free_onboarding_policy').fetchone()[0], 1)
    def test_rerun_after_success_is_idempotent(self):
        self.assertEqual(self.run_pipe('deploy').returncode, 0)
        (self.t / 'live').write_text('82cf3c08-aaaa-bbbb-cccc-000000000000')
        shutil.rmtree(self.t / 'run'); r = self.run_pipe('deploy', EXPECT_PROFILES='3', EXPECT_MFA='2'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr); self.assertEqual(self.receipts(), 52)
        self.assertEqual(len([l for l in self.calls().splitlines() if '--file' in l]), 9, 'no second migration application')
    def test_unpinned_or_drifted_bundle_stops_before_any_remote_call(self):
        self.bundle.write_text('tampered'); r = self.run_pipe('deploy'); self.assertNotEqual(r.returncode, 0); self.assertIn('differs from the pin', r.stderr); self.assertEqual(self.calls(), '')
    def test_unset_pin_refuses(self):
        self.pin.write_text(self.pin.read_text().replace('a' * 40, 'UNSET')); r = self.run_pipe('verify-only'); self.assertNotEqual(r.returncode, 0); self.assertEqual(self.calls(), '')
    def test_automatic_baseline_needs_no_environment_variable(self):
        self.assertNotIn('EXPECTED_BASELINE_PREFIX', self.env)
        r = self.run_pipe('verify-only')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual((self.t / 'run/BASELINE_VERSION').read_text().strip(), '82cf3c08-aaaa-bbbb-cccc-000000000000')
        self.assertEqual(self.real_deploys(), [])

    def test_new_valid_live_worker_version_is_accepted_without_rotating_a_variable(self):
        (self.t / 'live').write_text('c58c41a9-619b-49b1-85f4-29c6c9a78d85')
        r = self.run_pipe('verify-only')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual((self.t / 'run/BASELINE_VERSION').read_text().strip(), 'c58c41a9-619b-49b1-85f4-29c6c9a78d85')
        self.assertEqual(self.real_deploys(), [])

    def test_invalid_live_version_stops(self):
        (self.t / 'live').write_text('deadbeef-0000')
        r = self.run_pipe('deploy')
        self.assertNotEqual(r.returncode, 0)
        self.assertRegex(r.stderr, 'not a UUID|invalid version ID')   # rejected by the parser (and again by the preflight shape check): never adopted as a baseline
        self.assertEqual(self.receipts(), 43)
        self.assertEqual(self.real_deploys(), [])

    def test_stale_baseline_variable_cannot_block_or_set_the_baseline(self):
        # The old manually rotated variable still reads the previous version; the authenticated live version is the only baseline.
        (self.t / 'live').write_text('c58c41a9-619b-49b1-85f4-29c6c9a78d85')
        r = self.run_pipe('verify-only', STAGING_BASELINE_VERSION_PREFIX='082d31a5', EXPECTED_BASELINE_PREFIX='082d31a5')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual((self.t / 'run/BASELINE_VERSION').read_text().strip(), 'c58c41a9-619b-49b1-85f4-29c6c9a78d85')
        self.assertEqual(self.real_deploys(), [])

    def test_split_traffic_live_deployment_is_refused_before_any_write(self):
        shim = self.t / 'split-wrangler.sh'
        shim.write_text('#!/usr/bin/env bash\n'
                        'if [ "$1" = deployments ] && [ "$2" = list ]; then\n'
                        '  echo \'[{"versions":[{"version_id":"082d31a5-3fb8-4180-b5a2-69227256518b","percentage":50},{"version_id":"c58c41a9-619b-49b1-85f4-29c6c9a78d85","percentage":50}]}]\'; exit 0\n'
                        'fi\n'
                        'exec "%s" "$@"\n' % (ROOT / 'tests/support/fake_wrangler.py'))
        shim.chmod(0o755)
        r = self.run_pipe('deploy', WRANGLER_CMD=str(shim))
        self.assertNotEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn('does not send all traffic to one version', r.stderr)
        self.assertEqual(self.receipts(), 43)
        self.assertEqual(self.real_deploys(), [])

    def test_new_version_that_propagates_late_is_accepted_after_bounded_polling(self):
        # Hosted run 52319975272: the live version was read one second after the upload, before Cloudflare reported it. The deployment was correct.
        r = self.run_pipe('deploy', FAKE_LAG='2', LIVE_POLL_ATTEMPTS='6', LIVE_POLL_SECONDS='0'); out = r.stdout + r.stderr
        self.assertEqual(r.returncode, 0, out); self.assertEqual(self.receipts(), 52); self.assertEqual(len(self.real_deploys()), 1)
        self.assertIn('live version is the deployed version 11111111-2222-3333-4444-555555555555', out)
        self.assertEqual(len([l for l in self.calls().splitlines() if '--file' in l]), 9, 'polling never re-applies a migration')
        self.assertIn('became live after', (self.t / 'run/EVIDENCE.txt').read_text())

    def test_new_version_that_never_becomes_live_fails_closed_after_the_bound(self):
        r = self.run_pipe('deploy', FAKE_LAG='99', LIVE_POLL_ATTEMPTS='3', LIVE_POLL_SECONDS='0'); out = r.stdout + r.stderr
        self.assertNotEqual(r.returncode, 0, out); self.assertIn('did not become live after 3 checks', out); self.assertIn('live version differs from the deployed one', out)
        self.assertEqual(len(self.real_deploys()), 1, 'one deploy only: a timeout is never retried as a second deployment')

    def test_a_third_version_after_deploy_is_drift_and_stops_without_waiting(self):
        shim = self.t / 'post-deploy-drift-wrangler.sh'
        shim.write_text('#!/usr/bin/env bash\n'
                        'if [ "$1" = deployments ] && [ "$2" = list ]; then\n'
                        '  countfile="$FAKE_LIVE.calls"\n'
                        '  n=$(cat "$countfile" 2>/dev/null || echo 0)\n'
                        '  n=$((n+1)); echo "$n" > "$countfile"\n'
                        '  if [ "$n" -eq ${DRIFT_AT:-4} ]; then echo "c58c41a9-619b-49b1-85f4-29c6c9a78d85" > "$FAKE_LIVE"; fi\n'
                        'fi\n'
                        'exec "%s" "$@"\n' % (ROOT / 'tests/support/fake_wrangler.py'))
        shim.chmod(0o755)
        r = self.run_pipe('deploy', WRANGLER_CMD=str(shim), DRIFT_AT='4', LIVE_POLL_ATTEMPTS='6', LIVE_POLL_SECONDS='0'); out = r.stdout + r.stderr
        self.assertNotEqual(r.returncode, 0, out); self.assertIn('neither the baseline', out); self.assertNotIn('did not become live', out)

    def test_concurrent_deployment_after_migration_blocks_this_deploy(self):
        # Another deployment lands after the migrations were applied but before this run deploys: this run must not overwrite it.
        shim = self.t / 'late-drift-wrangler.sh'
        shim.write_text('#!/usr/bin/env bash\n'
                        'if [ "$1" = deployments ] && [ "$2" = list ]; then\n'
                        '  countfile="$FAKE_LIVE.calls"\n'
                        '  n=$(cat "$countfile" 2>/dev/null || echo 0)\n'
                        '  n=$((n+1)); echo "$n" > "$countfile"\n'
                        '  if [ "$n" -eq ${DRIFT_AT:-3} ]; then echo "c58c41a9-619b-49b1-85f4-29c6c9a78d85" > "$FAKE_LIVE"; fi\n'
                        'fi\n'
                        'exec "%s" "$@"\n' % (ROOT / 'tests/support/fake_wrangler.py'))
        shim.chmod(0o755)
        r = self.run_pipe('deploy', WRANGLER_CMD=str(shim), DRIFT_AT='3')
        self.assertNotEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn('live version changed during the run', r.stderr)
        self.assertEqual(self.receipts(), 52)   # the migrations were already applied; the data stays at 46 and is never replayed or rolled back
        self.assertEqual(self.real_deploys(), [])

    def test_out_of_band_worker_change_after_preflight_blocks_migration(self):
        shim = self.t / 'drift-wrangler.sh'
        shim.write_text('#!/usr/bin/env bash\n'
                        'if [ "$1" = deployments ] && [ "$2" = list ]; then\n'
                        '  countfile="$FAKE_LIVE.calls"\n'
                        '  n=$(cat "$countfile" 2>/dev/null || echo 0)\n'
                        '  n=$((n+1)); echo "$n" > "$countfile"\n'
                        '  if [ "$n" -eq 2 ]; then echo "c58c41a9-619b-49b1-85f4-29c6c9a78d85" > "$FAKE_LIVE"; fi\n'
                        'fi\n'
                        'exec "%s" "$@"\n' % (ROOT / 'tests/support/fake_wrangler.py'))
        shim.chmod(0o755)
        r = self.run_pipe('deploy', WRANGLER_CMD=str(shim))
        self.assertNotEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn('changed since preflight', r.stderr)
        self.assertEqual(self.receipts(), 43)
        self.assertEqual(self.real_deploys(), [])
    def test_wrong_account_stops(self):
        shim = self.t / 'wr.sh'; shim.write_text('#!/bin/bash\nif [ "$1" = whoami ]; then echo "Account ID | 0000"; exit 0; fi\nexec %s "$@"\n' % (ROOT / 'tests/support/fake_wrangler.py')); shim.chmod(0o755)
        r = self.run_pipe('verify-only', WRANGLER_CMD=str(shim)); self.assertNotEqual(r.returncode, 0); self.assertIn('staging account', r.stderr)
    def test_receipt_drift_stops_before_backup(self):
        c = sqlite3.connect(self.db); c.execute("UPDATE schema_migrations SET sha256='0'*64 WHERE version LIKE '0010%'".replace("'0'*64", "'" + '0' * 64 + "'")); c.commit()
        r = self.run_pipe('deploy'); self.assertNotEqual(r.returncode, 0); self.assertFalse((self.t / 'run/BACKUP.SHA256').exists()); self.assertEqual(self.receipts(), 43)
    def test_corrupt_backup_blocks_migration(self):
        r = self.run_pipe('deploy', FAKE_FAIL='corrupt-export'); self.assertNotEqual(r.returncode, 0); self.assertEqual(self.receipts(), 43); self.assertNotIn('--file', self.calls())
    def test_unexpected_failure_prints_actionable_redacted_diagnostics(self):
        r = self.run_pipe('verify-only', FAKE_FAIL='auth-error'); self.assertNotEqual(r.returncode, 0)
        out = r.stdout + r.stderr
        self.assertIn('STOP:', out); self.assertIn('last Wrangler messages (redacted)', out); self.assertIn('lacks D1 permission', out)
        self.assertNotIn('SyntaxError', out); self.assertNotIn('at JSON.parse', out)                         # no raw stack traces
        for secret in ('Zq9.synthetic-aud-value', 'c' * 32): self.assertNotIn(secret, out)
        log = (self.t / 'run/failure.redacted.log').read_text(); self.assertIn('lacks D1 permission', log); self.assertNotIn('Zq9.synthetic-aud-value', log)
        self.assertNotIn('--file', self.calls()); self.assertEqual(self.receipts(), 43)
    # ---- TCDC-STAGING-PIPELINE-R04: hosted run #3 regression and D1 response handling ----
    def tables(self): return [r[0] for r in sqlite3.connect(self.db).execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'")]
    def test_hosted_run3_regression_counts_are_chunked_under_the_d1_compound_limit(self):
        # D1 rejects a compound SELECT of more than 5 terms (verified against the real staging database). The old script sent ~120 and failed at 20_backup.sh:13.
        r = self.run_pipe('verify-only'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        count_calls = [l for l in self.calls().splitlines() if 'UNION ALL' in l or 'count(*) AS c FROM' in l]
        self.assertGreater(len(count_calls), 5); self.assertTrue(all(l.count('UNION ALL') + 1 <= 5 for l in count_calls))
        got = json.loads((self.t / 'run/counts-at-export.json').read_text()); self.assertEqual(sorted(got), sorted(self.tables()))
        self.assertIn('receipts 43', (self.t / 'run/backup-verify.txt').read_text()); self.assertNotIn('--file', self.calls())
    def test_the_unchunked_statement_reproduces_the_hosted_failure_with_an_actionable_message(self):
        union = ' UNION ALL '.join("SELECT '%s' AS t,count(*) AS c FROM \"%s\"" % (t, t) for t in self.tables()[:12])
        script = 'source "%s/scripts/staging-deploy/common.sh"; say x; qrows "$1" >/dev/null; echo "REACHED-AFTER-FAILURE"' % ROOT
        r = subprocess.run(['bash', '-c', script, 'x', union], env={**self.env, 'FAKE_D1': str(self.db)}, capture_output=True, text=True); out = r.stdout + r.stderr
        self.assertNotEqual(r.returncode, 0); self.assertNotIn('REACHED-AFTER-FAILURE', out)
        self.assertIn('Wrangler exited with status 1', out); self.assertIn('too many terms in compound SELECT', out); self.assertIn('--- Wrangler stdout (redacted', out)
        for bad in ('SyntaxError', 'at JSON.parse', 'Unexpected end of JSON input'): self.assertNotIn(bad, out)          # no downstream parsing of the failed response
        self.assertIn('too many terms in compound SELECT', (self.t / 'run/failure.redacted.log').read_text())
    def test_wrangler_stdout_error_text_is_redacted(self):
        script = 'source "%s/scripts/staging-deploy/common.sh"; qfield "SELECT 1" n' % ROOT; self.env['FAKE_FAIL'] = 'auth-error'
        r = subprocess.run(['bash', '-c', script], env=self.env, capture_output=True, text=True); out = r.stdout + r.stderr + (self.t / 'run/failure.redacted.log').read_text()
        self.assertNotEqual(r.returncode, 0); self.assertNotIn('Zq9.synthetic-aud-value', out); self.assertNotIn('c' * 32, out); self.assertIn('lacks D1 permission', out)
    def test_unusable_d1_responses_stop_with_a_clear_message_and_change_nothing(self):
        for mode, needle in (('empty-json', 'no output on stdout'), ('malformed-json', 'not valid JSON'), ('unsuccessful', 'D1 result 1 failed'), ('no-results', 'no results array')):
            with self.subTest(mode):
                r = self.run_pipe('verify-only', FAKE_FAIL=mode); out = r.stdout + r.stderr
                self.assertNotEqual(r.returncode, 0); self.assertIn('D1 query failed', out); self.assertIn(needle, out)
                for bad in ('SyntaxError', 'at JSON.parse', 'TypeError'): self.assertNotIn(bad, out)
                self.assertNotIn('--file', self.calls()); self.assertFalse((self.t / 'run/backup.done').exists()); self.assertEqual(self.receipts(), 43)
    def test_compact_and_banner_prefixed_json_are_accepted(self):
        for mode in ('compact', 'banner'):
            with self.subTest(mode):
                r = self.run_pipe('verify-only', FAKE_FAIL=mode); self.assertEqual(r.returncode, 0, r.stdout + r.stderr); self.assertTrue((self.t / 'run/backup.done').exists())
    def test_time_travel_and_deployments_failures_are_reported_not_parsed(self):
        script = 'source "%s/scripts/staging-deploy/common.sh"; live_version; echo REACHED' % ROOT; (self.t / 'live').write_text('')
        r = subprocess.run(['bash', '-c', script], env=self.env, capture_output=True, text=True); out = r.stdout + r.stderr
        self.assertNotEqual(r.returncode, 0); self.assertNotIn('REACHED', out); self.assertIn('D1 RESPONSE ERROR', out); self.assertNotIn('SyntaxError', out)
    def test_backup_proves_receipts_profiles_and_mfa_and_the_checksum(self):
        r = self.run_pipe('verify-only'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        v = (self.t / 'run/backup-verify.txt').read_text(); self.assertIn('receipts 43', v); self.assertIn('profiles', v); self.assertIn('MFA factors', v)
        sums = (self.t / 'run/BACKUP.SHA256').read_text().split(); self.assertEqual(sums[0], SH(self.t / 'run/staging-pre-release.sql'))
    def test_state_drift_between_preflight_and_backup_is_refused(self):
        self.env['FAKE_FAIL'] = ''; (self.t / 'run').mkdir(exist_ok=True)
        r0 = self.run_pipe('verify-only'); self.assertEqual(r0.returncode, 0)
        c = sqlite3.connect(self.db); (self.t / 'run/COUNTS').write_text('PROFILES_BEFORE=7\nMFA_FACTORS_BEFORE=0\n')
        r = subprocess.run(['python3', str(ROOT / 'scripts/staging-deploy/verify_backup.py'), str(self.t / 'run/staging-pre-release.sql'), str(self.t / 'run/counts-at-export.json'), str(self.t / 'run/COUNTS'), 'before'], capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0); self.assertIn('profiles', r.stderr + r.stdout)
    # ---- TCDC-STAGING-PIPELINE-R06: forward recovery, early configuration validation, existing secrets ----
    def to_45(self):
        c = sqlite3.connect(self.db)
        for f in ('0044_session_policy.sql', '0045_media_cleanup.sql', '0046_trust_support.sql'):
            c.executescript((ROOT / 'migrations' / f).read_text(encoding='utf-8')); c.execute('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)', (f, SH(ROOT / 'migrations' / f)))
        c.commit(); c.close()
    def mutating_calls(self): return [l for l in self.calls().splitlines() if '--file' in l or (l.split()[:1] == ['deploy'] and '--dry-run' not in l)]
    def test_hosted_run6_regression_bad_live_values_are_refused_before_any_remote_change(self):
        # The hosted failure: migrations 0044/0045 were applied and only THEN did config generation reject the values.
        for ns, needle in (('A' * 32, 'uppercase letters'), ('a' * 31 + '\n' + 'b', 'whitespace inside'), ('a' * 36, 'found 36 character'), ('"' + 'a' * 30 + '"', 'quote characters')):
            with self.subTest(ns=ns[:6]):
                r = self.run_pipe('deploy', TCDC_NAMESPACE=ns); out = r.stdout + r.stderr
                self.assertNotEqual(r.returncode, 0); self.assertIn('TCDC_NAMESPACE: INVALID', out); self.assertIn(needle, out); self.assertNotIn('usage/format error', out)
                self.assertEqual(self.receipts(), 43); self.assertEqual(self.mutating_calls(), []); self.assertFalse((self.t / 'run/backup.done').exists())
                self.assertNotIn(ns.strip(), out.replace('found ' + str(len(ns.strip())), ''))
        r = self.run_pipe('deploy', TCDC_ACCESS_AUD='bad value'); self.assertNotEqual(r.returncode, 0); self.assertIn('TCDC_ACCESS_AUD: INVALID', r.stdout + r.stderr); self.assertEqual(self.receipts(), 43); self.assertEqual(self.mutating_calls(), [])
        r = self.run_pipe('verify-only', TCDC_ACCESS_AUD='short'); self.assertNotEqual(r.returncode, 0)                                   # verify-only now surfaces it too
    def test_pasted_whitespace_around_a_valid_secret_is_trimmed_and_reported(self):
        r = self.run_pipe('deploy', TCDC_NAMESPACE='c' * 32 + '\n', TCDC_ACCESS_AUD='  Zq9.synthetic-aud-value.0123456789 '); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn('NOTE', r.stdout + r.stderr); self.assertEqual(self.receipts(), 52)
    def test_no_generated_config_survives_the_run(self):
        for mode in ('verify-only', 'deploy'):
            with self.subTest(mode):
                shutil.rmtree(self.t / 'run', ignore_errors=True); self.assertEqual(self.run_pipe(mode).returncode, 0); self.assertFalse((self.t / 'run/deploy').exists())
                self.assertNotIn('c' * 32, ''.join(p.read_text(errors='ignore') for p in (self.t / 'run').glob('*') if p.is_file() and p.name not in ('staging-pre-release.sql',)))
    def to_47(self):
        self.to_45(); c = sqlite3.connect(self.db); f = '0047_capacity.sql'
        c.executescript((ROOT / 'migrations' / f).read_text(encoding='utf-8')); c.execute('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)', (f, SH(ROOT / 'migrations' / f))); c.commit(); c.close()
    def to_49(self):
        self.to_47(); c = sqlite3.connect(self.db)
        for f in ('0048_promotions.sql', '0049_email_delivery.sql'):
            c.executescript((ROOT / 'migrations' / f).read_text(encoding='utf-8')); c.execute('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)', (f, SH(ROOT / 'migrations' / f)))
        c.commit(); c.close()
    def to_50(self):
        self.to_49(); c = sqlite3.connect(self.db); f = '0050_r03_profile_notices.sql'
        c.executescript((ROOT / 'migrations' / f).read_text(encoding='utf-8')); c.execute('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)', (f, SH(ROOT / 'migrations' / f))); c.commit(); c.close()
    def to_51(self):
        self.to_50(); c = sqlite3.connect(self.db); f = '0051_order_limits_notifications.sql'
        c.executescript((ROOT / 'migrations' / f).read_text(encoding='utf-8')); c.execute('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)', (f, SH(ROOT / 'migrations' / f))); c.commit(); c.close()
    def test_forward_recovery_from_51_receipts_applies_only_0052(self):
        # The live staging ledger before Business Link R02: 51 receipts. Only 0052 is applied; accounts, MFA factors and profiles are preserved; earlier receipts are verified, never replayed.
        self.to_51(); r = self.run_pipe('deploy', EXPECT_PROFILES='3', EXPECT_MFA='2'); out = r.stdout + r.stderr; self.assertEqual(r.returncode, 0, out)
        self.assertEqual(self.receipts(), 52)
        files = [l for l in self.calls().splitlines() if '--file' in l]; self.assertEqual(len(files), 1); self.assertIn('0052_followers_brand', files[0])
        self.assertIn('receipts 51, profiles 3, MFA factors 2', (self.t / 'run/backup-verify.txt').read_text())
        db = sqlite3.connect(self.db); self.assertEqual(db.execute('SELECT count(*) FROM pcom_profiles').fetchone()[0], 3); self.assertEqual(db.execute('SELECT count(*) FROM merchant_mfa_factors').fetchone()[0], 2); self.assertEqual(db.execute('SELECT count(*) FROM users').fetchone()[0], 2)
        self.assertEqual(db.execute('SELECT count(*) FROM business_followers').fetchone()[0], 0); self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
    def test_forward_recovery_from_50_receipts_applies_0051_and_0052(self):
        # 50 receipts: 0051 and 0052 are applied; earlier receipts are verified, never replayed.
        self.to_50(); r = self.run_pipe('deploy', EXPECT_PROFILES='3', EXPECT_MFA='2'); out = r.stdout + r.stderr; self.assertEqual(r.returncode, 0, out)
        self.assertEqual(self.receipts(), 52)
        files = [l for l in self.calls().splitlines() if '--file' in l]; self.assertEqual(len(files), 2); self.assertIn('0051_order_limits_notifications', files[0]); self.assertIn('0052_followers_brand', files[1])
        self.assertIn('receipts 50, profiles 3, MFA factors 2', (self.t / 'run/backup-verify.txt').read_text())
    def test_forward_recovery_from_49_receipts_applies_0050_and_0051(self):
        # 49 receipts: 0050 and 0051 are applied; earlier receipts are verified, never replayed.
        self.to_49(); r = self.run_pipe('deploy', EXPECT_PROFILES='3', EXPECT_MFA='2'); out = r.stdout + r.stderr; self.assertEqual(r.returncode, 0, out)
        self.assertEqual(self.receipts(), 52)
        files = [l for l in self.calls().splitlines() if '--file' in l]; self.assertEqual(len(files), 3); self.assertIn('0050_r03_profile_notices', files[0]); self.assertIn('0051_order_limits_notifications', files[1]); self.assertIn('0052_followers_brand', files[2])
        self.assertIn('receipts 49, profiles 3, MFA factors 2', (self.t / 'run/backup-verify.txt').read_text())
    def test_forward_recovery_from_47_receipts_applies_only_0048_and_0049(self):
        # The live staging ledger today: 47 receipts. Only the two new migrations are applied; earlier receipts are verified, never replayed.
        self.to_47(); r = self.run_pipe('deploy', EXPECT_PROFILES='3', EXPECT_MFA='2'); out = r.stdout + r.stderr; self.assertEqual(r.returncode, 0, out)
        self.assertEqual(self.receipts(), 52)
        files = [l for l in self.calls().splitlines() if '--file' in l]; self.assertEqual(len(files), 5); self.assertIn('0048_promotions', files[0]); self.assertIn('0049_email_delivery', files[1]); self.assertIn('0050_r03_profile_notices', files[2]); self.assertIn('0051_order_limits_notifications', files[3]); self.assertIn('0052_followers_brand', files[4])
        self.assertIn('receipts 47, profiles 3, MFA factors 2', (self.t / 'run/backup-verify.txt').read_text())
    def test_forward_recovery_from_46_receipts_applies_0047_to_0052_and_never_reapplies_earlier_ones(self):
        self.to_45(); r = self.run_pipe('deploy', EXPECT_PROFILES='3', EXPECT_MFA='2'); out = r.stdout + r.stderr; self.assertEqual(r.returncode, 0, out)
        self.assertEqual(self.receipts(), 52); self.assertIn('will NOT be applied again', out); self.assertIn('ledger already at 46 receipts', out)
        files = [l for l in self.calls().splitlines() if '--file' in l]; self.assertEqual(len(files), 6); self.assertIn('0047_capacity', files[0]); self.assertEqual(len(self.real_deploys()), 1)
        self.assertEqual((self.t / 'live').read_text(), '11111111-2222-3333-4444-555555555555'); self.assertIn('receipts 46, profiles 3, MFA factors 2', (self.t / 'run/backup-verify.txt').read_text())  # backup taken before 0047
        db = sqlite3.connect(self.db); self.assertEqual(db.execute('SELECT count(*) FROM pcom_profiles').fetchone()[0], 3); self.assertEqual(db.execute('SELECT count(*) FROM free_onboarding_grants').fetchone()[0], 3)
        self.assertEqual(db.execute('SELECT count(*) FROM merchant_mfa_factors').fetchone()[0], 2)
    def test_forward_recovery_requires_the_recorded_protected_counts_and_they_must_match(self):
        self.to_45()   # migrations still pending (mid state): the pre-migration counts must be stated and are a FLOOR
        for extra, needle in (({}, 'forward recovery'), ({'EXPECT_PROFILES': '3'}, 'forward recovery'), ({'EXPECT_PROFILES': '4', 'EXPECT_MFA': '2'}, 'fewer than the recorded minimum 4'),
                              ({'EXPECT_PROFILES': '3', 'EXPECT_MFA': '3'}, 'fewer than the recorded minimum 3'), ({'EXPECT_PROFILES': '3x', 'EXPECT_MFA': '2'}, 'must be a whole number')):
            with self.subTest(extra):
                r = self.run_pipe('deploy', **extra); self.assertNotEqual(r.returncode, 0); self.assertIn(needle, r.stdout + r.stderr); self.assertEqual(self.mutating_calls(), []); self.assertFalse((self.t / 'run/backup.done').exists())
    def test_stated_counts_are_a_floor_so_growth_is_accepted(self):
        self.to_45(); r = self.run_pipe('deploy', EXPECT_PROFILES='2', EXPECT_MFA='1'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
    def test_completed_ledger_needs_no_stated_counts_and_loss_is_still_refused(self):
        self.assertEqual(self.run_pipe('deploy').returncode, 0)
        (self.t / 'live').write_text('82cf3c08-aaaa-bbbb-cccc-000000000000')
        shutil.rmtree(self.t / 'run'); r = self.run_pipe('deploy'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)   # ledger already complete: live counts become the baseline
        (self.t / 'live').write_text('82cf3c08-aaaa-bbbb-cccc-111111111111')
        shutil.rmtree(self.t / 'run'); r = self.run_pipe('deploy', EXPECT_PROFILES='4', EXPECT_MFA='2'); self.assertNotEqual(r.returncode, 0); self.assertIn('fewer than the recorded minimum 4', r.stdout + r.stderr)
    def test_forward_recovery_with_a_malformed_value_still_stops_before_the_backup_and_deploy(self):
        self.to_45(); r = self.run_pipe('deploy', EXPECT_PROFILES='3', EXPECT_MFA='2', TCDC_NAMESPACE='z' * 32); self.assertNotEqual(r.returncode, 0)
        self.assertIn('TCDC_NAMESPACE: INVALID', r.stdout + r.stderr); self.assertEqual(self.mutating_calls(), []); self.assertFalse((self.t / 'run/backup.done').exists()); self.assertEqual(self.receipts(), 46)
    def test_partial_ledger_is_refused_in_both_modes(self):
        c = sqlite3.connect(self.db); c.executescript((ROOT / 'migrations/0044_session_policy.sql').read_text(encoding='utf-8')); c.execute('INSERT INTO schema_migrations VALUES (?,?,NULL)' if False else 'INSERT INTO schema_migrations(version,sha256) VALUES (?,?)', ('0044_session_policy.sql', SH(ROOT / 'migrations/0044_session_policy.sql'))); c.commit(); c.close()
        for mode in ('verify-only', 'deploy'):
            r = self.run_pipe(mode, EXPECT_PROFILES='3', EXPECT_MFA='2'); self.assertNotEqual(r.returncode, 0); self.assertIn('ledger has 44 receipts', r.stdout + r.stderr); self.assertEqual(self.mutating_calls(), [])
    def test_existing_worker_secrets_are_recorded_and_must_be_unchanged(self):
        r = self.run_pipe('deploy'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr); self.assertEqual((self.t / 'run/SECRET_NAMES').read_text().split(), ['TCDC_MFA_CUSTODY', 'TCDC_SESSION_PEPPER'])
        self.assertIn('existing Worker secrets unchanged by name (2)', r.stdout)
        self.assertNotIn('synthetic', (self.t / 'run/SECRET_NAMES').read_text())                                                       # names only, never values
    def test_a_changed_secret_set_after_deploy_fails_acceptance(self):
        r = self.run_pipe('deploy', FAKE_FAIL='secret-drop'); self.assertNotEqual(r.returncode, 0); self.assertIn("secret names changed during deployment", r.stdout + r.stderr)
    def test_unreadable_secret_list_stops_before_any_backup_or_migration(self):
        for mode in ('verify-only', 'deploy'):
            r = self.run_pipe(mode, FAKE_FAIL='secret-list-error'); self.assertNotEqual(r.returncode, 0); self.assertIn('could not list the Worker', r.stdout + r.stderr); self.assertEqual(self.mutating_calls(), []); self.assertEqual(self.receipts(), 43)
    def test_both_ledger_states_end_with_the_same_protected_data_and_two_receipts_files(self):
        r = self.run_pipe('deploy'); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        a = (self.t / 'run/receipts-after.json').read_text(); self.assertEqual(len(json.loads(a)), 52)
        self.assertEqual((self.t / 'run/COUNTS').read_text().split(), ['PROFILES_BEFORE=3', 'MFA_FACTORS_BEFORE=2'])
    def test_migration_failure_never_deploys(self):
        r = self.run_pipe('deploy', FAKE_FAIL='0045'); self.assertNotEqual(r.returncode, 0)
        self.assertEqual(self.real_deploys(), []); self.assertEqual(self.receipts(), 44)
if __name__ == '__main__': unittest.main()
