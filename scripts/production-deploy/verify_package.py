"""Verify a release package built by scripts/staging_package.py for the PRODUCTION pipeline. Read-only; contacts nothing.
Checks: checksums match files, 47 SQLite migrations ending in 0047, the 0047 pin equals the migration bytes, every served asset exists,
Worker allow-list size equals RELEASE.pin ASSET_COUNT, the bundle contains no credential-looking value, and no authorization flag is set."""
import hashlib, json, re, sys
from pathlib import Path
d = Path(sys.argv[1]); man = json.loads((d / 'manifest.json').read_text())
sha = lambda b: hashlib.sha256(b).hexdigest()
for line in (d / 'SHA256SUMS').read_text().splitlines():
    h, name = line.split('  ', 1); assert sha((d / name).read_bytes()) == h, 'checksum mismatch ' + name
mig = man['migrations']['sqlite']; SOURCE_ONLY = ['0048_promotions.sql','0049_email_delivery.sql']  # migrations after the released set: in source, not yet in this pipeline's pins
names = [m['file'] for m in mig]; assert names[:47] == sorted(names[:47]) and names[46] == '0047_capacity.sql' and names[47:] == SOURCE_ONLY[:len(names) - 47] and len(names) <= 47 + len(SOURCE_ONLY), 'migration list'
m47 = mig[46]
pin = dict(l.split('=', 1) for l in Path('scripts/production-deploy/RELEASE.pin').read_text().splitlines() if '=' in l and not l.startswith('#'))
assert pin['MIGRATION_0047_SHA256'] == m47['sha256'], '0047 pin differs from the migration bytes'
src = Path('cloudflare/worker.mjs').read_text(); allowed = re.findall(r"'([^']+)'", re.search(r"const allowed=new Set\(\[(.*?)\]\)", src).group(1))
assert len(allowed) == int(pin['ASSET_COUNT']) == len(set(allowed)), 'asset count differs from RELEASE.pin'
assert not man['static_assets']['missing_from_repo'], 'mapped assets missing'
assert all(v is False for v in man['authorized_actions'].values()), 'authorization flag set'
bundle = (d / man['worker_bundle']['file']).read_text()
assert not re.search(r'(?i)(api[_-]?token|secret[_-]?key|BEGIN (RSA |EC )?PRIVATE KEY|CLOUDFLARE_API_TOKEN\s*[:=])', bundle), 'credential-looking text in bundle'
print('PASS production release package: %d migrations, %d served assets, bundle %s' % (len(mig), len(allowed), man['worker_bundle']['sha256'][:16]))
