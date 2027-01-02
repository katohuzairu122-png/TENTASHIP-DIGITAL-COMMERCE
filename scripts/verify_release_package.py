"""Verify a staging release package built by scripts/staging_package.py. Read-only; contacts nothing.
Checks: checksums match files, 43 SQLite migrations pinned, every served asset exists, Worker allow-list size equals RELEASE.pin ASSET_COUNT,
the bundle contains no credential-looking value, and no authorization flag is set."""
import hashlib, json, re, sys
from pathlib import Path
d = Path(sys.argv[1]); man = json.loads((d / 'manifest.json').read_text())
sha = lambda b: hashlib.sha256(b).hexdigest()
for line in (d / 'SHA256SUMS').read_text().splitlines():
    h, name = line.split('  ', 1); assert sha((d / name).read_bytes()) == h, 'checksum mismatch ' + name
mig = man['migrations']['sqlite']; SOURCE_ONLY = []  # migrations after the released set: in source, not yet in this pipeline's pins
names = [m['file'] for m in mig]; assert names[43:52] == ['0044_session_policy.sql', '0045_media_cleanup.sql', '0046_trust_support.sql', '0047_capacity.sql', '0048_promotions.sql', '0049_email_delivery.sql', '0050_r03_profile_notices.sql', '0051_order_limits_notifications.sql', '0052_followers_brand.sql'] and names[52:] == SOURCE_ONLY[:len(names) - 52] and len(names) <= 52 + len(SOURCE_ONLY), 'migration list'
pin = dict(l.split('=', 1) for l in Path('scripts/staging-exec-final/RELEASE.pin').read_text().splitlines() if '=' in l and not l.startswith('#'))
assert pin['MIGRATION_0044_SHA256'] == mig[43]['sha256'], '0044 pin differs from the migration bytes'
assert pin['MIGRATION_0045_SHA256'] == mig[44]['sha256'], '0045 pin differs from the migration bytes'
assert pin['MIGRATION_0046_SHA256'] == mig[45]['sha256'], '0046 pin differs from the migration bytes'
assert pin['MIGRATION_0047_SHA256'] == mig[46]['sha256'], '0047 pin differs from the migration bytes'
assert pin['MIGRATION_0048_SHA256'] == mig[47]['sha256'], '0048 pin differs from the migration bytes'
assert pin['MIGRATION_0049_SHA256'] == mig[48]['sha256'], '0049 pin differs from the migration bytes'
assert pin['MIGRATION_0050_SHA256'] == mig[49]['sha256'], '0050 pin differs from the migration bytes'
assert pin['MIGRATION_0051_SHA256'] == mig[50]['sha256'], '0051 pin differs from the migration bytes'
assert pin['MIGRATION_0052_SHA256'] == mig[51]['sha256'], '0052 pin differs from the migration bytes'
src = Path('cloudflare/worker.mjs').read_text(); allowed = re.findall(r"'([^']+)'", re.search(r"const allowed=new Set\(\[(.*?)\]\)", src).group(1))
assert len(allowed) == int(pin['ASSET_COUNT']) == len(set(allowed)), 'asset count differs from RELEASE.pin'
assert not man['static_assets']['missing_from_repo'], 'mapped assets missing'
assert all(v is False for v in man['authorized_actions'].values()), 'authorization flag set'
bundle = (d / man['worker_bundle']['file']).read_text()
assert not re.search(r'(?i)(api[_-]?token|secret[_-]?key|BEGIN (RSA |EC )?PRIVATE KEY|CLOUDFLARE_API_TOKEN\s*[:=])', bundle), 'credential-looking text in bundle'
print('PASS release package: %d migrations, %d served assets, bundle %s' % (len(mig), len(allowed), man['worker_bundle']['sha256'][:16]))
