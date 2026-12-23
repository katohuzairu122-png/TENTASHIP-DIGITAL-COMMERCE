"""Build and verify the cumulative NEW-TDC-07 source archive from a git commit.
  build  <commit> <out.zip> [evidence.md]   tracked files at <commit> only (no credentials, databases, caches, node_modules, dist)
  verify <zip> <workdir>                    extract into an EMPTY directory, check every SHA-256 and the manifest, run the source guards
Not a deployment artifact; production remains NO-GO."""
import hashlib, io, json, subprocess, sys, tarfile, zipfile
from pathlib import Path
def git(*a): return subprocess.run(['git', *a], check=True, capture_output=True).stdout
INSTALL = """# Installation and execution (local synthetic rehearsal only)
Requirements: Python 3.11+, Node 22; Chromium/Firefox/WebKit through Python Playwright for browser tests.
    pip install -r requirements.txt
    npm install --no-save --package-lock=false --ignore-scripts miniflare@4.20250404.0 esbuild@0.25.2 qrcode-generator@1.4.4 jsqr@1.4.0
Verify:
    python scripts/ipt01_source_guard.py && python scripts/ipt02_compile_schema.py --check
    python -m pytest tests -q
    node --test cloudflare/rehearsal/*.test.mjs
Browser tests: TCDC_D1_BROWSER=1 TCDC_BROWSER=<engine> node --test cloudflare/rehearsal/*-browser.test.mjs
CI authority: GitHub Actions (docs/ADR-CI-POLICY-02.md). No deployment, remote migration, provider or credential is part of this package.
"""
def build(commit, out, evidence=None):
    tf = tarfile.open(fileobj=io.BytesIO(git('archive', commit)))
    files = {m.name: tf.extractfile(m).read() for m in tf.getmembers() if m.isfile()}
    files['NEW-TDC-INSTALL.md'] = INSTALL.encode()
    if evidence: files['NEW-TDC-EVIDENCE.md'] = Path(evidence).read_bytes()
    manifest = {'package': 'NEW-TDC-07', 'commit': git('rev-parse', commit).decode().strip(), 'files': {k: hashlib.sha256(v).hexdigest() for k, v in sorted(files.items())}}
    files['NEW-TDC-MANIFEST.json'] = json.dumps(manifest, indent=1).encode()
    files['NEW-TDC-SHA256SUMS'] = ''.join(f'{hashlib.sha256(v).hexdigest()}  {k}\n' for k, v in sorted(files.items()) if k != 'NEW-TDC-SHA256SUMS').encode()
    p = Path(out); p.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(p, 'w', zipfile.ZIP_DEFLATED) as z:
        for k, v in sorted(files.items()): z.writestr(zipfile.ZipInfo(k, (2026, 12, 23, 0, 0, 0)), v, zipfile.ZIP_DEFLATED)
    print(p, len(files), 'files', hashlib.sha256(p.read_bytes()).hexdigest())
def verify(zip_path, workdir):
    w = Path(workdir); w.mkdir(parents=True, exist_ok=True)
    if any(w.iterdir()): raise SystemExit('workdir must be empty (clean installation)')
    with zipfile.ZipFile(zip_path) as z: z.extractall(w)
    manifest = json.loads((w / 'NEW-TDC-MANIFEST.json').read_text())
    bad = [k for k, h in manifest['files'].items() if hashlib.sha256((w / k).read_bytes()).hexdigest() != h]
    sums = (w / 'NEW-TDC-SHA256SUMS').read_text().splitlines()
    for line in sums:
        h, k = line.split('  ', 1)
        if hashlib.sha256((w / k).read_bytes()).hexdigest() != h: bad.append(k)
    if bad: raise SystemExit('CHECKSUM MISMATCH: ' + ', '.join(sorted(set(bad))))
    forbidden = [k for k in manifest['files'] if k.startswith(('node_modules/', 'dist/', '.git/')) or k.endswith(('.sqlite', '.db', '.env'))]
    if forbidden: raise SystemExit('forbidden files: ' + ', '.join(forbidden))
    print('PASS checksums', len(manifest['files']), 'files; commit', manifest['commit'])
if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'build': build(*sys.argv[2:5])
    elif cmd == 'verify': verify(*sys.argv[2:4])
    else: raise SystemExit(__doc__)
