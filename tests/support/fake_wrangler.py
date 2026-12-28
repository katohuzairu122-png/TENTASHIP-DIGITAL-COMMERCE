#!/usr/bin/env python3
"""Offline stand-in for the Wrangler CLI used ONLY by tests/test_staging_deploy_workflow.py. It models a staging D1 as a local SQLite file
(FAKE_D1) and records every call; it contacts nothing and holds no credential. FAKE_FAIL=<step> makes that step fail."""
import json, os, re, shutil, sqlite3, sys, hashlib
a = sys.argv[1:]; db_path = os.environ['FAKE_D1']; log = os.environ['FAKE_LOG']
open(log, 'a').write(' '.join(a) + '\n')
fail = os.environ.get('FAKE_FAIL', '')
def out_json(rows):
    # Real `wrangler d1 execute --json` prints a multi-line array; FAKE_FAIL selects other shapes a hosted run could meet.
    if fail == 'empty-json': return
    if fail == 'malformed-json': print('[ {"results": [ {"n": '); return
    if fail == 'unsuccessful': print(json.dumps([{'results': [], 'success': False, 'error': 'D1_ERROR: something failed'}], indent=2)); return
    if fail == 'no-results': print(json.dumps([{'success': True}], indent=2)); return
    if fail == 'banner': print(' \u26c5\ufe0f wrangler 4.176.0\n-------------------')
    doc = [{'results': rows, 'success': True}]
    print(json.dumps(doc) if fail == 'compact' else json.dumps(doc, indent=2))
def opt(n):
    return a[a.index(n) + 1] if n in a else None
if a[0] == 'whoami':
    print('You are logged in with an API Token.\n| Account Name | Account ID |\n| INFINICUS LLC | b0ca727d821092e2e14720223ac07edb |'); sys.exit(0)
if a[:2] == ['d1', 'execute']:
    c = sqlite3.connect(db_path); c.isolation_level = None
    if fail == 'auth-error' and opt('--command'):
        sys.stderr.write('Authentication error [code: 10000] for ' + os.environ.get('TCDC_ACCESS_AUD', '') + ': token lacks D1 permission\n'); sys.exit(1)
    if opt('--command') and opt('--command').upper().count('UNION ALL') + 1 > 5 and not os.environ.get('FAKE_NO_COMPOUND_LIMIT'):
        # D1 really rejects a compound SELECT with more than 5 terms. Wrangler --json prints the error object on STDOUT, exits 1 and leaves STDERR empty:
        # exactly what the hosted run #3 showed (empty "last Wrangler messages", no explanation).
        print(json.dumps({'error': {'text': 'too many terms in compound SELECT: SQLITE_ERROR [code: 7500]', 'kind': 'error', 'name': 'APIError', 'code': 7500}}, indent=2)); sys.exit(1)
    if opt('--command'):
        cur = c.execute(opt('--command')); cols = [d[0] for d in cur.description] if cur.description else []
        out_json([dict(zip(cols, r)) for r in cur.fetchall()]); sys.exit(0)
    f = opt('--file'); name = os.path.basename(f)
    if fail and fail in name: print('simulated failure'); sys.exit(1)
    c.executescript(open(f, encoding='utf-8').read()); print('applied'); sys.exit(0)
if a[:3] == ['d1', 'time-travel', 'info']:
    print(json.dumps({'bookmark': '00000001-00000002-0000000a-' + 'ab' * 16})); sys.exit(0)
if a[:2] == ['d1', 'export']:
    if fail == 'export': sys.exit(1)
    src = sqlite3.connect(db_path); dst = opt('--output')
    open(dst, 'w', encoding='utf-8').write('\n'.join(src.iterdump()) + '\n')
    if fail == 'corrupt-export': open(dst, 'a').write('\nINSERT INTO nowhere VALUES (1);\n')
    sys.exit(0)
if a[:2] == ['deployments', 'list']:
    lag = os.environ['FAKE_LIVE'] + '.lag'   # FAKE_LAG=N: the new version becomes visible only after N further listings (Cloudflare propagation delay)
    if os.path.exists(lag):
        k = int(open(lag).read() or 0)
        if k <= 0: os.replace(os.environ['FAKE_LIVE'] + '.pending', os.environ['FAKE_LIVE']); os.remove(lag)
        else: open(lag, 'w').write(str(k - 1))
    v = open(os.environ['FAKE_LIVE'] if os.path.exists(os.environ['FAKE_LIVE']) else os.devnull).read().strip()
    print(json.dumps([{'versions': [{'version_id': v, 'percentage': 100}]}])); sys.exit(0)
if a[:2] == ['secret', 'list']:
    sf = os.environ['FAKE_LIVE'] + '.secrets'; names = open(sf).read().split() if os.path.exists(sf) else ['TCDC_MFA_CUSTODY', 'TCDC_SESSION_PEPPER']
    if fail == 'secret-list-error': sys.stderr.write('Authentication error [code: 10000]\n'); sys.exit(1)
    print(json.dumps([{'name': n, 'type': 'secret_text'} for n in names], indent=2)); sys.exit(0)
if a[0] == 'deploy':
    cfg = json.load(open(opt('-c'))); d = os.path.dirname(opt('-c'))
    if '--dry-run' in a:
        o = opt('--outdir'); os.makedirs(o, exist_ok=True); shutil.copy(os.path.join(d, cfg['main']), os.path.join(o, 'index.mjs'))
        n = len(os.listdir(os.path.join(d, 'assets')))
        print('Read %d files from the assets directory\nYour Worker has access to the following bindings:\nenv.DB (tentaship-commerce-db-staging) D1 Database\nenv.MEDIA (tentaship-commerce-media-staging) R2 Bucket\nenv.ASSETS Assets' % n)
        for k, v in cfg['vars'].items(): print('env.%s ("%s") Environment Variable' % (k, v if len(v) <= 20 else v[:20] + '...'))   # real wrangler truncates long values
        sys.exit(0)
    if fail == 'deploy': sys.exit(1)
    nv = '11111111-2222-3333-4444-555555555555'
    if os.environ.get('FAKE_LAG'): open(os.environ['FAKE_LIVE'] + '.pending', 'w').write(nv); open(os.environ['FAKE_LIVE'] + '.lag', 'w').write(os.environ['FAKE_LAG'])
    else: open(os.environ['FAKE_LIVE'], 'w').write(nv)
    if fail == 'secret-drop': open(os.environ['FAKE_LIVE'] + '.secrets', 'w').write('TCDC_MFA_CUSTODY')
    print('Current Version ID: ' + nv); sys.exit(0)
sys.exit('unsupported fake wrangler call: %s' % a)
