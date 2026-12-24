#!/usr/bin/env python3
"""Offline stand-in for the Wrangler CLI used ONLY by tests/test_staging_deploy_workflow.py. It models a staging D1 as a local SQLite file
(FAKE_D1) and records every call; it contacts nothing and holds no credential. FAKE_FAIL=<step> makes that step fail."""
import json, os, re, shutil, sqlite3, sys, hashlib
a = sys.argv[1:]; db_path = os.environ['FAKE_D1']; log = os.environ['FAKE_LOG']
open(log, 'a').write(' '.join(a) + '\n')
fail = os.environ.get('FAKE_FAIL', '')
def out_json(rows): print(json.dumps([{'results': rows, 'success': True}], indent=2))
def opt(n):
    return a[a.index(n) + 1] if n in a else None
if a[0] == 'whoami':
    print('You are logged in with an API Token.\n| Account Name | Account ID |\n| INFINICUS LLC | b0ca727d821092e2e14720223ac07edb |'); sys.exit(0)
if a[:2] == ['d1', 'execute']:
    c = sqlite3.connect(db_path); c.isolation_level = None
    if fail == 'auth-error' and opt('--command'):
        sys.stderr.write('Authentication error [code: 10000] for ' + os.environ.get('TCDC_ACCESS_AUD', '') + ': token lacks D1 permission\n'); sys.exit(1)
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
    v = open(os.environ['FAKE_LIVE'] if os.path.exists(os.environ['FAKE_LIVE']) else os.devnull).read().strip()
    print(json.dumps([{'versions': [{'version_id': v, 'percentage': 100}]}])); sys.exit(0)
if a[0] == 'deploy':
    cfg = json.load(open(opt('-c'))); d = os.path.dirname(opt('-c'))
    if '--dry-run' in a:
        o = opt('--outdir'); os.makedirs(o, exist_ok=True); shutil.copy(os.path.join(d, cfg['main']), os.path.join(o, 'index.mjs'))
        n = len(os.listdir(os.path.join(d, 'assets')))
        print('Read %d files from the assets directory\nYour Worker has access to the following bindings:\nenv.DB (tentaship-commerce-db-staging) D1 Database\nenv.MEDIA (tentaship-commerce-media-staging) R2 Bucket\nenv.ASSETS Assets' % n)
        for k, v in cfg['vars'].items(): print('env.%s ("%s") Environment Variable' % (k, v))
        sys.exit(0)
    if fail == 'deploy': sys.exit(1)
    nv = '11111111-2222-3333-4444-555555555555'; open(os.environ['FAKE_LIVE'], 'w').write(nv)
    print('Current Version ID: ' + nv); sys.exit(0)
sys.exit('unsupported fake wrangler call: %s' % a)
