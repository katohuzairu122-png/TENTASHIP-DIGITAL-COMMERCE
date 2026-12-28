"""Read-only production release verifier: exact source, bundle, 49 migrations and served assets."""
import hashlib, json, re, sys, zipfile
from pathlib import Path
d = Path(sys.argv[1]); man = json.loads((d / 'manifest.json').read_text())
sha = lambda b: hashlib.sha256(b).hexdigest()
for line in (d / 'SHA256SUMS').read_text().splitlines():
    h, name = line.split('  ', 1); assert sha((d / name).read_bytes()) == h, 'checksum mismatch ' + name
pin = dict(l.split('=', 1) for l in Path('scripts/production-deploy/RELEASE.pin').read_text().splitlines() if '=' in l and not l.startswith('#'))
assert man['source_commit'] == pin['SOURCE_COMMIT'], 'source commit differs from RELEASE.pin'
bundle_bytes = (d / man['worker_bundle']['file']).read_bytes()
assert sha(bundle_bytes) == man['worker_bundle']['sha256'] == pin['BUNDLE_SHA256'], 'bundle differs from RELEASE.pin'
mig = man['migrations']['sqlite']; names = [m['file'] for m in mig]
assert len(names) == 49 and all(re.fullmatch(f'{i:04d}_[a-z0-9_]+[.]sql', name) for i, name in enumerate(names, 1)), 'migration list is not the exact 0001–0049 prefix'
assert names[46:] == ['0047_capacity.sql', '0048_promotions.sql', '0049_email_delivery.sql'], 'migration list'
for m in mig[46:]:
    assert pin['MIGRATION_' + m['file'][:4] + '_SHA256'] == m['sha256'], m['file'] + ' pin differs from migration bytes'
# Inspect the pinned archive, not the newer workflow checkout. A main-only asset change cannot affect the release.
archives = list(d.glob('TCDC-*-cumulative-source.zip')); assert len(archives) == 1, 'expected one source archive'
with zipfile.ZipFile(archives[0]) as z:
    assert sorted(n for n in z.namelist() if re.fullmatch(r'migrations/\d{4}_.*[.]sql', n)) == ['migrations/' + n for n in names], 'archive contains a different migration set'
    for m in mig:
        assert sha(z.read('migrations/' + m['file'])) == m['sha256'], 'archive migration hash mismatch: ' + m['file']
    src = z.read('cloudflare/worker.mjs').decode(); allowed = re.findall(r"'([^']+)'", re.search(r"const allowed=new Set\(\[(.*?)\]\)", src).group(1))
    assert len(allowed) == int(pin['ASSET_COUNT']) == len(set(allowed)), 'asset count differs from RELEASE.pin'
    assert all('tcdc/static/' + f in z.namelist() for f in allowed), 'served assets missing from pinned archive'
assert not man['static_assets']['missing_from_repo'], 'mapped assets missing'
assert all(v is False for v in man['authorized_actions'].values()), 'authorization flag set'
bundle = bundle_bytes.decode()
assert not re.search(r'(?i)(api[_-]?token|secret[_-]?key|BEGIN (RSA |EC )?PRIVATE KEY|CLOUDFLARE_API_TOKEN\s*[:=])', bundle), 'credential-looking text in bundle'
print('PASS production release package: %d migrations, %d served assets, bundle %s' % (len(mig), len(allowed), man['worker_bundle']['sha256'][:16]))
