"""Generate (never deploy) the reviewed Wrangler config and the exact asset directory (the Worker allowed set; 26 files from RFINAL) for restricted staging.
Usage: TCDC_NAMESPACE=<32hex> TCDC_ACCESS_AUD=<64hex> staging_wrangler_config.py <git-ref> <out_dir>
Reads only tracked files from the ref and two NON-secret live variable values from the environment (they are deliberately
absent from the repository). Writes <out_dir>/wrangler.jsonc and <out_dir>/assets/. Contacts nothing; modifies nothing remote.
Secrets (TCDC_MFA_CUSTODY, TCDC_STAGING_ACCESS_EMAILS) are never written: Wrangler keeps existing secret bindings on deploy."""
import json, os, re, subprocess, sys
from pathlib import Path
ref, out = sys.argv[1], Path(sys.argv[2])
git = lambda *a: subprocess.run(['git', *a], check=True, capture_output=True).stdout
ns, aud = os.environ.get('TCDC_NAMESPACE', ''), os.environ.get('TCDC_ACCESS_AUD', '')
if not re.fullmatch(r'[a-f0-9]{32}', ns) or not re.fullmatch(r'[A-Za-z0-9._-]{16,128}', aud): sys.exit('TCDC_NAMESPACE (32 hex) and TCDC_ACCESS_AUD must be supplied from the live configuration')
commit = git('rev-parse', ref).decode().strip()
c = json.loads(git('show', f'{commit}:cloudflare/staging-deployment-contract.json'))
allowed = re.findall(r"'([^']+)'", re.search(r"const allowed=new Set\(\[(.*?)\]\)", git('show', f'{commit}:cloudflare/worker.mjs').decode()).group(1))
assets = out / 'assets'; assets.mkdir(parents=True, exist_ok=True)
for f in allowed: (assets / f).write_bytes(git('show', f'{commit}:tcdc/static/{f}'))
w, v = c['worker'], c['variables']
cfg = {'name': w['name'], 'main': 'src/cloudflare/worker.mjs', 'compatibility_date': w['compatibilityDate'], 'compatibility_flags': w['compatibilityFlags'],
 'workers_dev': False, 'preview_urls': False, 'routes': [{'pattern': h, 'custom_domain': True} for h in w['customDomains']],
 'd1_databases': [{'binding': 'DB', 'database_name': c['bindings']['DB']['name'], 'database_id': c['bindings']['DB']['id']}],
 'r2_buckets': [{'binding': 'MEDIA', 'bucket_name': c['bindings']['MEDIA']['name']}],
 'assets': {'binding': 'ASSETS', 'directory': './assets', 'run_worker_first': True},
 'vars': {'TCDC_ENVIRONMENT': v['TCDC_ENVIRONMENT'], 'TCDC_RUNTIME': v['TCDC_RUNTIME'], 'TCDC_EXPIRY_ENABLED': v['TCDC_EXPIRY_ENABLED'], 'TCDC_STAGING_HOST': v['TCDC_STAGING_HOST'],
  'TCDC_ACCESS_ISSUER': v['TCDC_ACCESS_ISSUER'], 'TCDC_NAMESPACE': ns, 'TCDC_ACCESS_AUD': aud},
 'triggers': {'crons': []}, 'observability': {'enabled': False}}
(out / 'wrangler.jsonc').write_text(json.dumps(cfg, indent=1) + '\n'); print(len(allowed), 'assets;', 'config written (no secrets)')
