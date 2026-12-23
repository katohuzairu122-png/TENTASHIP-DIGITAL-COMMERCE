"""Build cumulative NEW-TDC source packages from git. Usage: new_tdc_package.py <base> <head> <out_dir> <evidence.json>
Each stage = tracked files at <base>, overlaid with that stage's files (and all earlier stages') from <head>.
Excludes credentials, databases, caches and anything untracked (git archive only ships tracked files)."""
import hashlib, io, json, subprocess, sys, tarfile, zipfile
from pathlib import Path
base, head, out, evidence = sys.argv[1:5]
ev = json.loads(Path(evidence).read_text())
def git(*a): return subprocess.run(['git', *a], check=True, capture_output=True).stdout
changed = [f for f in git('diff', '--name-only', base, head).decode().split('\n') if f]
STAGE = {
 1: ['docs/NEW-TDC-01-RECONCILIATION.md', '.gitignore'],
 2: ['cloudflare/rehearsal/service-schedule.test.mjs'],
 3: ['cloudflare/rehearsal/commerce-integrity.test.mjs'],
}
STAGE[4] = [f for f in changed if f not in sum((STAGE[i] for i in (1, 2, 3)), []) and f not in ('CLAUDE.md', 'scripts/new_tdc_package.py')]
SECTION = {
 1: "\n## NEW-TDC-01 — Source and architecture reconciliation (provisional)\nBaseline reconciled in `docs/NEW-TDC-01-RECONCILIATION.md`. Capacity-group scheduling for service rules and mobile service mode remain fail-closed. Production NO-GO.\n",
 2: "\n## NEW-TDC-02 — Service commerce evidence (provisional)\nAdds concurrency and idempotency evidence for native service scheduling (one allocation winner, exact-retry idempotency). No capability was enabled.\n",
 3: "\n## NEW-TDC-03 — Commerce integrity evidence (provisional)\nAdds oversell, negative-stock, hold/reconcile, immutable-history and tenant-isolation tests through the real routes.\n",
}
head_claude = git('show', head + ':CLAUDE.md').decode()
base_claude = git('show', base + ':CLAUDE.md').decode()
def claude_for(stage):
    return head_claude if stage == 4 else base_claude + ''.join(SECTION[i] for i in range(1, stage + 1))
INSTALL = """# Installation and execution (local synthetic rehearsal only)
Requirements: Python 3.11+, Node 22, Chromium/Firefox/WebKit via Python Playwright (browser tests only).
    pip install -r requirements.txt
    npm install --no-save --package-lock=false --ignore-scripts miniflare@4.20250404.0 esbuild@0.25.2 qrcode-generator@1.4.4 jsqr@1.4.0
Run:
    python -m pytest tests -q
    node --test cloudflare/rehearsal/*.test.mjs
    python scripts/ipt01_source_guard.py && python scripts/ipt02_compile_schema.py --check
Browser tests: TCDC_D1_BROWSER=1 node --test cloudflare/rehearsal/*-browser.test.mjs (set TCDC_BROWSER, CHROMIUM_PATH).
No deployment, remote migration, provider or credential is part of this package. Production remains NO-GO.
"""
NAMES = {1: 'Source and architecture reconciliation', 2: 'Service commerce evidence', 3: 'Commerce integrity evidence', 4: 'Account security and recovery'}
for stage in (1, 2, 3, 4):
    files = {}
    tf = tarfile.open(fileobj=io.BytesIO(git('archive', base)))
    for m in tf.getmembers():
        if m.isfile(): files[m.name] = tf.extractfile(m).read()
    for s in range(1, stage + 1):
        for f in STAGE[s]:
            try: files[f] = git('show', head + ':' + f)
            except subprocess.CalledProcessError: files.pop(f, None)
    files['CLAUDE.md'] = claude_for(stage).encode()
    st = ev['stages'][str(stage)]
    files['NEW-TDC-INSTALL.md'] = INSTALL.encode()
    files['NEW-TDC-EVIDENCE.md'] = (f"# NEW-TDC-0{stage} — {NAMES[stage]}\nClassification: {st['classification']}\n\n" + '\n'.join('- ' + l for l in st['evidence']) + '\n').encode()
    files['NEW-TDC-BLOCKERS.md'] = ("# Remaining blocker register (all stages)\n" + '\n'.join('- ' + l for l in ev['blockers']) + "\n\nSee also docs/BATCH-20-RELEASE-BLOCKERS.md, docs/MVP-01-BLOCKER-REGISTER.md.\n").encode()
    files['NEW-TDC-MANIFEST.json'] = json.dumps({'package': f'NEW-TDC-0{stage}', 'base': base, 'head': head, 'files': {k: hashlib.sha256(v).hexdigest() for k, v in sorted(files.items())}}, indent=1).encode()
    files['NEW-TDC-SHA256SUMS'] = ''.join(f'{hashlib.sha256(v).hexdigest()}  {k}\n' for k, v in sorted(files.items())).encode()
    path = Path(out) / f'NEW-TDC-0{stage}.zip'
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        for k, v in sorted(files.items()): z.writestr(zipfile.ZipInfo(k, (2026, 12, 22, 0, 0, 0)), v, zipfile.ZIP_DEFLATED)
    print(path, len(files), 'files', hashlib.sha256(path.read_bytes()).hexdigest())
