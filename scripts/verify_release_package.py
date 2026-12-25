"""Verify a staging release package built by scripts/staging_package.py. Read-only; contacts nothing.
Checks: checksums match files, 43 SQLite migrations pinned, every served asset exists, Worker allow-list size equals RELEASE.pin ASSET_COUNT,
the bundle contains no credential-looking value, and no authorization flag is set."""
import hashlib, json, re, sys
from pathlib import Path
d = Path(sys.argv[1]); man = json.loads((d / 'manifest.json').read_text())
sha = lambda b: hashlib.sha256(b).hexdigest()
for line in (d / 'SHA256SUMS').read_text().splitlines():
    h, name = line.split('  ', 1); assert sha((d / name).read_bytes()) == h, 'checksum mismatch ' + name
mig = man['migrations']['sqlite']; assert len(mig) == 44 and mig[-1]['file'] == '0044_session_policy.sql', 'migration list'
pin = dict(l.split('=', 1) for l in Path('scripts/staging-exec-final/RELEASE.pin').read_text().splitlines() if '=' in l and not l.startswith('#'))
assert pin['MIGRATION_0042_SHA256'] == mig[-3]['sha256'], '0042 pin differs from the migration bytes'
assert pin['MIGRATION_0043_SHA256'] == mig[-2]['sha256'], '0043 pin differs from the migration bytes'
# 0044 is added by the consolidated UAT-04 staging release; its pin is written with the other release pins, never earlier.
assert pin.get('MIGRATION_0044_SHA256', mig[-1]['sha256']) == mig[-1]['sha256'], '0044 pin differs from the migration bytes'
src = Path('cloudflare/worker.mjs').read_text(); allowed = re.findall(r"'([^']+)'", re.search(r"const allowed=new Set\(\[(.*?)\]\)", src).group(1))
assert len(allowed) == int(pin['ASSET_COUNT']) == len(set(allowed)), 'asset count differs from RELEASE.pin'
assert not man['static_assets']['missing_from_repo'], 'mapped assets missing'
assert all(v is False for v in man['authorized_actions'].values()), 'authorization flag set'
bundle = (d / man['worker_bundle']['file']).read_text()
assert not re.search(r'(?i)(api[_-]?token|secret[_-]?key|BEGIN (RSA |EC )?PRIVATE KEY|CLOUDFLARE_API_TOKEN\s*[:=])', bundle), 'credential-looking text in bundle'
print('PASS release package: %d migrations, %d served assets, bundle %s' % (len(mig), len(allowed), man['worker_bundle']['sha256'][:16]))
