"""Static production-port inventory; no cloud operations or approval mechanism."""
import argparse
import hashlib
import json
import re
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
RULES = {
    'sqlite_driver': r'\bsqlite3\b',
    'sqlite_writer_lock': r'BEGIN IMMEDIATE',
    'sqlite_pragma': r'\bPRAGMA\b',
    'sqlite_replace': r'INSERT OR (?:REPLACE|IGNORE)',
    'sqlite_triggers': r'\bRAISE\s*\(',
    'sqlite_catalog': r'\bsqlite_master\b',
    'sqlite_placeholders_review': r'\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^\n]*\?',
    'reference_server': r'\bwsgiref\b',
}
def inventory(root=ROOT):
    """File/line evidence, not a SQL parser or an exhaustive portability analysis."""
    matches = {key: [] for key in RULES}
    for path in sorted([*(root/'tcdc').glob('*.py'), *(root/'migrations').glob('*.sql')]):
        if path.name == 'architecture.py': continue
        for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
            for key, pattern in RULES.items():
                if re.search(pattern, line, re.I):
                    matches[key].append({'file':path.relative_to(root).as_posix(),'line':number})
    return {'candidate_stack':'python-wsgi-postgresql','ratified':False,'production_supported':False,
            'migration_manifest':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted((root/'migrations').glob('*.sql'))},
            'static_review':{k:{'count':len(v),'locations':v} for k,v in matches.items()},
            'limitations':['heuristic matches only','parameter bindings, lock semantics and migration SQL require manual review','no PostgreSQL implementation or connection test']}
def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.parse_args()
    print(json.dumps(inventory(),indent=2))
if __name__=='__main__': main()
