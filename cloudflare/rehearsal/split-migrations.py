"""Export exact SQLite statements, preserving trigger bodies and migration bytes."""
import hashlib,json,sqlite3
from pathlib import Path
root=Path(__file__).resolve().parents[2]
baseline=json.loads((root/'docs/IPT01-IMPORT-MANIFEST.json').read_text())['source_files']
expected={Path(k).name:v for k,v in baseline.items() if k.startswith('migrations/') and k.endswith('.sql')}
expected.update(json.loads((root/'docs/IPT-MIGRATION-EXTENSIONS.json').read_text()))
files=sorted((root/'migrations').glob('*.sql'))
assert len(files)==len(expected) and set(expected)=={p.name for p in files}
assert [int(p.name[:4]) for p in files]==list(range(1,len(files)+1))
out=[]
for p in files:
    raw=p.read_bytes()
    digest=hashlib.sha256(raw).hexdigest()
    assert digest==expected[p.name],p.name
    statements=[]
    pending=''
    for line in raw.decode().splitlines(keepends=True):
        pending+=line
        if sqlite3.complete_statement(pending):
            statements.append(pending.strip())
            pending=''
    assert not pending.strip(),p.name
    out.append(dict(name=p.name,digest=digest,statements=statements))
print(json.dumps(out))
