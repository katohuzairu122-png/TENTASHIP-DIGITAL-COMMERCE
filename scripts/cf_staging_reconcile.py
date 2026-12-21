"""Read-only remote staging preflight and offline receipt preparation.

No deployment, secret creation, remote DDL or data mutation is executed here.
Requires the existing staging Wrangler login. Receipt SQL is generated only
after exact schema/seed equality, no existing namespace, and a clean FK check.
The target must remain isolated with no concurrent writers.
"""
import argparse
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parents[1]
DB = "tentaship-commerce-db-staging"
DB_ID = "124c227f-2cd6-4373-b02d-cc5f5eafe50e"
SCHEMA = """SELECT type,name,tbl_name,sql FROM sqlite_schema
WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
ORDER BY type,name"""
RECEIPTS = """CREATE TABLE schema_migrations(version TEXT PRIMARY KEY, sha256 TEXT NOT NULL,
applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"""
SEEDS = {"licence_policy", "platform_controls", "system_metadata"}
IDENT = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]*$")

def require(ok, message):
    if not ok:
        raise ValueError(message)

def migrations():
    result = json.loads(subprocess.check_output(
        [sys.executable, str(ROOT / "cloudflare/rehearsal/split-migrations.py")],
        cwd=ROOT, text=True))
    # This preflight verifies the authorized historical staging
    # baseline, not unapplied development migrations.
    require(len(result) >= 33, "missing historical migration baseline")
    historical = result[:33]
    require(
        len(historical) == 33
        and sum(len(x["statements"]) for x in historical) == 207,
        "unexpected historical staging migration baseline"
    )
    require(
        all(m["name"].startswith(f"{i:04d}_")
            for i, m in enumerate(historical, 1)),
        "invalid historical staging migration sequence"
    )
    return historical

def local_baseline(ms):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    for m in ms:
        for sql in m["statements"]:
            db.execute(sql)
    return db

def canonical_schema(rows):
    # The import uses the identical immutable source bytes. Only normalize
    # line endings and trailing statement terminators, not SQL literals.
    return { (r["type"], r["name"]):
             (r["tbl_name"], None if r["sql"] is None else
              r["sql"].replace("\r\n", "\n").strip().rstrip(";").strip())
             for r in rows }

def identifier(name):
    require(isinstance(name, str) and IDENT.fullmatch(name), "invalid schema identifier")
    return '"' + name + '"'

def compare(expected, actual):
    a, b = canonical_schema(expected), canonical_schema(actual)
    missing, extra = sorted(set(a)-set(b)), sorted(set(b)-set(a))
    changed = sorted(k for k in set(a)&set(b) if a[k] != b[k])
    require(not (missing or extra or changed),
            f"schema mismatch: missing={missing}, extra={extra}, changed={changed}")
    return hashlib.sha256(json.dumps(sorted((list(k), list(v)) for k,v in a.items()),
                                     separators=(",", ":")).encode()).hexdigest()

def canonical_rows(rows):
    return sorted(json.dumps(dict(r), sort_keys=True, separators=(",", ":")) for r in rows)

def reconcile(query, ms, *, registered_namespace=None):
    if registered_namespace is not None:
        require(re.fullmatch(r'[a-f0-9]{32}',registered_namespace), 'invalid expected namespace')
    with contextlib.closing(local_baseline(ms)) as local:
        if registered_namespace is not None:
            local.executescript(receipt_sql(ms))
            local.execute("INSERT INTO system_metadata VALUES ('worker_namespace',?)", (registered_namespace,))
        expected = [dict(r) for r in local.execute(SCHEMA)]
        actual = query([SCHEMA])[0]
        schema_digest = compare(expected, actual)
        tables = sorted(r["name"] for r in expected if r["type"] == "table")
        require(len(tables) == (98 if registered_namespace is not None else 97), "unexpected table count")
        seed_tables = SEEDS | ({"schema_migrations"} if registered_namespace is not None else set())
        counts = {}
        for start in range(0, len(tables), 10):
            group = tables[start:start+10]
            results = query(["SELECT COUNT(*) AS n FROM "+identifier(n) for n in group])
            require(len(results)==len(group), "incomplete remote count results")
            for table, rows in zip(group,results):
                require(len(rows)==1 and type(rows[0]["n"]) is int, "invalid count result")
                expected_count = local.execute("SELECT COUNT(*) FROM "+identifier(table)).fetchone()[0]
                require(rows[0]["n"] == expected_count, "non-pristine table: "+table)
                counts[table] = expected_count
        require({n for n,c in counts.items() if c} == seed_tables, "unexpected seed tables")
        for table, rows in zip(sorted(SEEDS),query(["SELECT * FROM "+identifier(n) for n in sorted(SEEDS)])):
            require(canonical_rows(rows)==canonical_rows(local.execute("SELECT * FROM "+identifier(table))),
                    "seed mismatch: "+table)
        if registered_namespace is not None:
            ledger = query(["SELECT version,sha256 FROM schema_migrations ORDER BY version"])[0]
            require(ledger == [{"version":m["name"],"sha256":m["digest"]} for m in ms], "receipt checksum mismatch")
        require(query(["PRAGMA foreign_key_check"])[0]==[], "foreign key violations")
    return {"schema_sha256":schema_digest,"tables":len(tables),"seed_tables":sorted(seed_tables),"receipts_verified":registered_namespace is not None,
            "migration_count":len(ms),"foreign_key_violations":0,"remote_mutations":False}

def receipt_sql(ms):
    statements = [RECEIPTS]
    for m in ms:
        require(re.fullmatch(r"[0-9]{4}_[a-z0-9_]+\.sql",m["name"]) and
                re.fullmatch(r"[a-f0-9]{64}",m["digest"]), "invalid receipt")
        statements.append("INSERT INTO schema_migrations(version,sha256) VALUES ('"+
                          m["name"]+"','"+m["digest"]+"')")
    return ";\n".join(statements)+";\n"

def remote_query(sqls):
    require(bool(os.environ.get("CLOUDFLARE_ACCOUNT_ID")), "explicit account required")
    npx = shutil.which("npx.cmd" if os.name=="nt" else "npx")
    require(npx is not None, "existing Wrangler/npm installation required")
    require(all(s.lstrip().upper().startswith(("SELECT ", "PRAGMA FOREIGN_KEY_CHECK")) for s in sqls),
            "read-only preflight")
    # One fixed target, explicitly remote; no query input accepted from CLI.
    proc = subprocess.run([npx,"--yes","wrangler@4.176.0","d1","execute",DB_ID,
                           "--remote","--json","--command",";\n".join(sqls)+";"],
                           cwd=ROOT,text=True,capture_output=True,check=False)
    require(proc.returncode==0, "remote read failed; inspect Wrangler authentication/permissions")
    result=json.loads(proc.stdout)
    require(isinstance(result,list) and len(result)==len(sqls) and
            all(x.get("success") is True and isinstance(x.get("results"),list) for x in result),
            "incomplete remote query")
    return [x["results"] for x in result]

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--receipt-output",type=Path,help="new offline SQL file outside repository; never executed")
    p.add_argument("--verify-registered",action="store_true",help="verify registered receipts and expected D1 namespace; no writes")
    args=p.parse_args()
    require(not (args.verify_registered and args.receipt_output), "registered verification cannot generate receipts")
    namespace = os.environ.get("TCDC_NAMESPACE") if args.verify_registered else None
    require(not args.verify_registered or bool(namespace), "TCDC_NAMESPACE required for registered verification")
    ms=migrations()
    report=reconcile(remote_query,ms,registered_namespace=namespace)
    if args.receipt_output:
        path=args.receipt_output.resolve()
        require(not path.is_relative_to(ROOT), "receipt file must be outside repository")
        with path.open("x",encoding="utf-8",newline="\n") as f:
            f.write(receipt_sql(ms))
        report["receipt_statements"]=34
        report["receipt_file"]=str(path)
    print(json.dumps(report,indent=2))

if __name__=="__main__":
    try:
        main()
    except (ValueError,OSError,sqlite3.Error,subprocess.SubprocessError) as e:
        raise SystemExit("NO-GO: "+str(e))
