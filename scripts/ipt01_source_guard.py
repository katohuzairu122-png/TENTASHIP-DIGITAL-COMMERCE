"""Repository-only heuristic source safety and baseline migration guard.
Not a substitute for an independent secret scan or production security review.
"""
import hashlib,json,re,subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent

def tracked():
    raw=subprocess.check_output(['git','ls-files','-z'],cwd=ROOT)
    return [Path(x.decode()) for x in raw.split(b'\0') if x]

def main():
    files=tracked();errors=[]
    patterns={
        'private key':rb'-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----',
        'GitHub token':rb'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})',
        'Stripe key':rb'\bsk_(?:live|test)_[A-Za-z0-9]{20,}',
        'AWS key ID':rb'\b(?:AKIA|ASIA)[A-Z0-9]{16}\b',
        'Google API key':rb'\bAIza[0-9A-Za-z_-]{35}\b',
        'credential URL':rb'(?:postgres(?:ql)?|mysql|redis)://[^\s/:]+:[^\s/@]+@',
    }
    # This scanner contains its own pattern strings, not actual credential values.
    for rel in files:
        path=ROOT/rel
        if path.is_symlink() or not path.is_file():errors.append(f'{rel}: not a regular file');continue
        if any(x in ('.data','.venv','venv','evidence','__pycache__','.secrets','secrets-private') for x in rel.parts) or rel.suffix.lower() in ('.db','.sqlite','.sqlite3','.pem','.key','.pfx','.p12','.zip','.bundle','.log','.secret','.credentials') or ((rel.name.startswith('.env') or rel.name.endswith('.env')) and not rel.name.endswith('.example')) or re.search(r'\.(?:sqlite3?|db)-(?:wal|shm|journal)$',rel.name):
            errors.append(f'{rel}: prohibited tracked material')
        raw=path.read_bytes()
        for label,pattern in patterns.items():
            if re.search(pattern,raw):errors.append(f'{rel}: possible {label}')
    baseline=json.loads((ROOT/'docs/IPT01-IMPORT-MANIFEST.json').read_text())['source_files']
    old={k:v for k,v in baseline.items() if k.startswith('migrations/') and k.endswith('.sql')}
    if len(old)!=27:errors.append('Expected 27 historical migrations')
    actual=sorted((ROOT/'migrations').glob('*.sql'))
    for rel,digest in old.items():
        p=ROOT/rel
        if not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest()!=digest:errors.append(f'{rel}: historical migration missing or changed')
    seen=set()
    for f in actual:
        m=re.fullmatch(r'(\d{4})_[a-z0-9_]+\.sql',f.name)
        if not m or int(m[1]) in seen:errors.append(f'{f.name}: invalid or duplicate migration sequence')
        else:
            n=int(m[1]);seen.add(n)
            if n<=27 and f.relative_to(ROOT).as_posix() not in old:errors.append(f'{f.name}: inserted historical migration')
    if seen!=set(range(1,len(actual)+1)):errors.append('Migration sequence contains gaps')
    extensions=json.loads((ROOT/'docs/IPT-MIGRATION-EXTENSIONS.json').read_text())
    if set(extensions)!={p.name for p in actual if int(p.name[:4])>27}:errors.append('Extension migration manifest differs')
    for name,digest in extensions.items():
        p=ROOT/'migrations'/name
        if not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest()!=digest:errors.append('Extension migration checksum differs')
    if errors:raise SystemExit('\n'.join(errors))
    print(f'PASS {len(files)} tracked files; heuristic secret and runtime artifact checks')
    print(f'PASS {len(old)} immutable baseline migrations; {len(actual)} sequential migrations')
    print('LIMIT heuristic scan only; no independent security or production certification')
if __name__=='__main__':main()
