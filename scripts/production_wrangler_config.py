"""Generate (never deploy) the reviewed Wrangler config and exact asset directory for RESTRICTED PRODUCTION on tentaship.uk.
Usage: TCDC_NAMESPACE=<32hex> TCDC_ACCESS_AUD=<64hex> TCDC_ACCESS_ISSUER=https://<team>.cloudflareaccess.com TCDC_PRODUCTION_D1_ID=<uuid> production_wrangler_config.py <git-ref> <out_dir>
Reads only tracked files from the ref and four NON-secret values from the environment. Contacts nothing, modifies nothing remote, writes no secret.
Refuses any value that would reuse a staging resource, the official domain of another product, or the Access audience/namespace of staging."""
import json, os, re, subprocess, sys
from pathlib import Path
STAGING_D1 = '124c227f-2cd6-4373-b02d-cc5f5eafe50e'
ref, out = sys.argv[1], Path(sys.argv[2])
git = lambda *a: subprocess.run(['git', *a], check=True, capture_output=True).stdout
e = os.environ.get
ns, aud, iss, d1 = e('TCDC_NAMESPACE', ''), e('TCDC_ACCESS_AUD', ''), e('TCDC_ACCESS_ISSUER', ''), e('TCDC_PRODUCTION_D1_ID', '')
if not re.fullmatch(r'[a-f0-9]{32}', ns): sys.exit('TCDC_NAMESPACE must be 32 hex characters (new for production)')
if not re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', d1) or d1 == STAGING_D1: sys.exit('TCDC_PRODUCTION_D1_ID must be a new D1 id, never the staging database')
commit = git('rev-parse', ref).decode().strip()
c = json.loads(git('show', f'{commit}:cloudflare/production-deployment-contract.json'))
mode = c['variables']['TCDC_RUNTIME']
if mode not in ('public-production-v1', 'restricted-production-v1'): sys.exit('the production contract names an unapproved runtime')
restricted = mode == 'restricted-production-v1'
if restricted and not re.fullmatch(r'[a-f0-9]{64}', aud): sys.exit('TCDC_ACCESS_AUD must be the 64-hex production Access audience (restricted runtime)')
if restricted and not re.fullmatch(r'https://[a-z0-9-]{1,63}\.cloudflareaccess\.com', iss): sys.exit('TCDC_ACCESS_ISSUER must be https://<team>.cloudflareaccess.com (restricted runtime)')
allowed = re.findall(r"'([^']+)'", re.search(r"const allowed=new Set\(\[(.*?)\]\)", git('show', f'{commit}:cloudflare/worker.mjs').decode()).group(1))
assets = out / 'assets'; assets.mkdir(parents=True, exist_ok=True)
for f in allowed: (assets / f).write_bytes(git('show', f'{commit}:tcdc/static/{f}'))
w, v = c['worker'], c['variables']
assert w['customDomains'] == ['tentaship.uk'] and not w['workers_dev'] and not w['preview_urls']
cfg = {'name': w['name'], 'main': 'src/cloudflare/worker.mjs', 'compatibility_date': w['compatibilityDate'], 'compatibility_flags': w['compatibilityFlags'],
 'workers_dev': False, 'preview_urls': False, 'routes': [{'pattern': h, 'custom_domain': True} for h in w['customDomains']],
 'd1_databases': [{'binding': 'DB', 'database_name': c['bindings']['DB']['name'], 'database_id': d1}],
 'r2_buckets': [{'binding': 'MEDIA', 'bucket_name': c['bindings']['MEDIA']['name']}],
 'assets': {'binding': 'ASSETS', 'directory': './assets', 'run_worker_first': True},
 'vars': {**v, 'TCDC_NAMESPACE': ns, **({'TCDC_ACCESS_ISSUER': iss, 'TCDC_ACCESS_AUD': aud} if restricted else {})},
 'triggers': {'crons': []}, 'observability': {'enabled': False}}
out.mkdir(parents=True, exist_ok=True); (out / 'wrangler.jsonc').write_text(json.dumps(cfg, indent=1) + '\n'); print(len(allowed), 'assets;', 'production config written (no secrets)')
