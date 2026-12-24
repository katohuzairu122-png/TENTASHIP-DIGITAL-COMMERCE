"""Build the controlled-staging PACKAGE from a git ref (source archive + worker bundle + manifest + checksums).
Usage: staging_package.py <git-ref> <out_dir>
Prepares artifacts only. It never reads credentials, contacts Cloudflare, migrates a remote database or deploys.
Only tracked files are archived (git archive), so secrets, databases, caches and dist/ are excluded by construction."""
import shutil, hashlib, json, re, subprocess, sys
from pathlib import Path
ref, out = sys.argv[1], Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
def git(*a): return subprocess.run(['git', *a], check=True, capture_output=True).stdout
sha = lambda b: hashlib.sha256(b).hexdigest()
commit = git('rev-parse', ref).decode().strip(); short = commit[:7]
archive = out / f'TCDC-{short}-cumulative-source.zip'
archive.write_bytes(git('archive', '--format=zip', commit))
files = [f for f in git('ls-tree', '-r', '--name-only', commit).decode().split('\n') if f]
def blob(p): return git('show', f'{commit}:{p}')
sql = sorted(f for f in files if re.fullmatch(r'migrations/\d{4}_.*\.sql', f))
pg = sorted(f for f in files if re.fullmatch(r'postgres_migrations/\d{4}_.*\.sql', f))
core = blob('cloudflare/rehearsal/application-core-d1.mjs').decode()
i = core.index('const assets=Object.freeze({'); j = core.index('});', i)
routes = re.findall(r"'(/[^']*)':\['([^']+)'", core[i:j]); mapped = sorted({f for _, f in routes})
missing = [f for f in mapped if f'tcdc/static/{f}' not in files]
# Worker bundle (esbuild, no network, no credentials): built from a clean checkout of the ref.
work = out / f'_checkout_{short}'
if work.exists(): subprocess.run(['rm', '-rf', str(work)], check=True)
work.mkdir(); subprocess.run(['tar', '-x', '-C', str(work)], input=git('archive', '--format=tar', commit), check=True)
nm = Path('node_modules')
if nm.exists():
    # The bundler records the path of every bundled dependency relative to the build directory. A symlinked node_modules therefore made the
    # bundle hash depend on WHERE the build ran (local vs hosted runner). Copy the one bundled dependency into the checkout so the recorded path is
    # 'node_modules/qrcode-generator/...' everywhere; the bundler's own tools stay symlinked (they never enter the bundle).
    (work / 'node_modules').mkdir()
    for entry in nm.resolve().iterdir():
        dest = work / 'node_modules' / entry.name
        if entry.name == 'qrcode-generator': shutil.copytree(entry, dest, symlinks=False)
        else: dest.symlink_to(entry)
bundle = out / f'tentaship-commerce-worker-{short}.mjs'
r = subprocess.run(['node', '--input-type=module', '-e', "import {buildWorker} from './cloudflare/worker-build.mjs';import {writeFileSync} from 'node:fs';writeFileSync(process.argv[1],await buildWorker())", str(bundle.resolve())], cwd=work, capture_output=True, text=True)
subprocess.run(['rm', '-rf', str(work)], check=True)
if r.returncode: sys.exit('worker bundle failed: ' + r.stderr[-400:])
contract = json.loads(blob('cloudflare/staging-deployment-contract.json'))
manifest = {
 'package': 'TCDC controlled-staging package (prepared, NOT deployed)', 'source_commit': commit, 'source_tree': git('rev-parse', commit + '^{tree}').decode().strip(),
 'archive': {'file': archive.name, 'sha256': sha(archive.read_bytes()), 'tracked_files': len(files)},
 'worker_bundle': {'file': bundle.name, 'sha256': sha(bundle.read_bytes()), 'bytes': bundle.stat().st_size},
 'migrations': {'sqlite': [{'file': Path(f).name, 'sha256': sha(blob(f))} for f in sql], 'postgres_rehearsal_only': len(pg)},
 'static_assets': {'route_mappings': len(routes), 'distinct_files': len(mapped), 'missing_from_repo': missing, 'directory_files': len([f for f in files if f.startswith('tcdc/static/')]), 'files': [{'file': f, 'sha256': sha(blob(f'tcdc/static/{f}'))} for f in mapped if f not in missing]},
 'staging_contract': {'worker': contract['worker']['name'], 'host': contract['worker']['customDomains'], 'bindings': list(contract['bindings']), 'secret_names_required': contract['requiredSecretNames'], 'recorded_deployed_commit': contract['verifiedStagingState']['deployedSourceCommit'], 'recorded_migration_receipts': contract['verifiedStagingState']['migrationReceiptsVerified'], 'recorded_on': contract['verifiedStagingState']['checkedAt']},
 'authorized_actions': {'remote_migration': False, 'staging_deployment': False, 'production': False, 'paid_services': False},
}
(out / 'manifest.json').write_text(json.dumps(manifest, indent=1, sort_keys=True) + '\n')
lines = [f'{sha((out / n).read_bytes())}  {n}' for n in (archive.name, bundle.name, 'manifest.json')]
(out / 'SHA256SUMS').write_text('\n'.join(lines) + '\n'); print('\n'.join(lines))
