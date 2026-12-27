#!/usr/bin/env bash
# TCDC encrypted offline backup — VERIFY (restore rehearsal, OFFLINE machine that holds the private key).
# Decrypts into a private temp dir, compares hashes with the manifest and, for a SQL export, loads it into a throw-away SQLite
# database and checks integrity, foreign keys and the migration ledger. Never touches a live database. Removes the plaintext after.
# Usage: verify.sh <sealed.age> <age-identity-file> [expected-receipts]
set -euo pipefail
enc="${1:?sealed file}"; idf="${2:?age identity (private key) file}"; want="${3:-}"
man="$enc.manifest.json"; [ -f "$man" ] || { echo "STOP: manifest missing" >&2; exit 1; }
tmp=$(mktemp -d); chmod 700 "$tmp"; trap 'rm -rf "$tmp"' EXIT
[ "$(sha256sum "$enc" | cut -d' ' -f1)" = "$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['ciphertext_sha256'])" "$man")" ] || { echo "FAIL: ciphertext hash differs from the manifest" >&2; exit 2; }
age -d -i "$idf" -o "$tmp/plain" "$enc"
[ "$(sha256sum "$tmp/plain" | cut -d' ' -f1)" = "$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['plaintext_sha256'])" "$man")" ] || { echo "FAIL: decrypted hash differs from the manifest" >&2; exit 2; }
echo "OK   ciphertext and plaintext hashes match the manifest"
if grep -q -m1 'CREATE TABLE' "$tmp/plain" 2>/dev/null; then
  python3 - "$tmp/plain" "$want" <<'P'
import sqlite3,sys
src,want=sys.argv[1],sys.argv[2]
c=sqlite3.connect(':memory:'); c.executescript(open(src,encoding='utf-8').read())
ic=c.execute('PRAGMA integrity_check').fetchone()[0]; fk=c.execute('PRAGMA foreign_key_check').fetchall()
n=c.execute('SELECT count(*) FROM schema_migrations').fetchone()[0]; tables=c.execute("SELECT count(*) FROM sqlite_master WHERE type='table'").fetchone()[0]
print(f'OK   SQL export loads: tables={tables} receipts={n} integrity={ic} fk_violations={len(fk)}')
if ic!='ok' or fk: sys.exit(3)
if want and int(want)!=n: print(f'FAIL expected {want} receipts'); sys.exit(3)
P
fi
echo "OK   restore rehearsal passed; plaintext removed on exit"
