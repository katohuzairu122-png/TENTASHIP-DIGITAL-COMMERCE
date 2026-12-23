#!/usr/bin/env bash
# UAT-01/02 step 0 — READ-ONLY preflight. Creates a private run folder on D:, rebuilds the Worker from the pinned commit,
# verifies it byte-for-byte against the pinned hash and checks the live baseline. Changes nothing remote.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
say "Tools"; for t in git node npm npx sha256sum curl tar; do command -v "$t" >/dev/null || die "missing tool: $t"; ok "$t"; done
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] || die "Node 20+ required"
git cat-file -e "$SOURCE_COMMIT^{commit}" 2>/dev/null || { git fetch -q origin; git cat-file -e "$SOURCE_COMMIT^{commit}" || die "pinned commit not in this clone (git fetch origin main)"; }
ok "pinned source commit ${SOURCE_COMMIT:0:7} present"
say "Private run area ($ROOT)"
mkdir -p "$ROOT"; RUN="$ROOT/$(date -u +%Y%m%dT%H%M%SZ)"; mkdir -p "$RUN"; chmod 700 "$RUN" 2>/dev/null || true
free_kb=$(df -k "$ROOT" | awk 'NR==2{print $4}'); [ "${free_kb:-0}" -ge 2097152 ] || die "less than 2 GiB free on the backup drive ($free_kb KiB)"
ok "free space $((free_kb/1024)) MiB"; echo test >"$RUN/.w" && rm "$RUN/.w"; echo "$RUN" >"$ROOT/CURRENT"; : >"$RUN/wrangler.err"
case "$(cd "$ROOT" && pwd -W 2>/dev/null || pwd)" in *TENTASHIP-DIGITAL-COMMERCE*) die "run area must be outside the repository";; esac
say "Rebuild Worker from pinned commit and verify"
mkdir -p "$RUN/src"; git archive --format=tar "$SOURCE_COMMIT" | tar -x -C "$RUN/src"
# The repository has no package.json; CI installs exactly these pins (no lockfile, no scripts, nothing saved).
( cd "$RUN/src" && npm install --no-save --package-lock=false --ignore-scripts --no-audit --no-fund esbuild@0.25.2 qrcode-generator@1.4.4 >>"$RUN/npm.log" 2>&1 ) || die "npm install failed (see $RUN/npm.log)"
( cd "$RUN/src" && node --input-type=module -e "import {buildWorker} from './cloudflare/worker-build.mjs';import {writeFileSync} from 'node:fs';writeFileSync('../worker.bundle.mjs',await buildWorker())" ) || die "bundle build failed"
got=$(sha256sum "$RUN/worker.bundle.mjs" | cut -d' ' -f1); [ "$got" = "$BUNDLE_SHA256" ] || die "bundle hash $got != pinned $BUNDLE_SHA256 (do not deploy)"
ok "bundle sha256 matches pin ${BUNDLE_SHA256:0:16}…"
for f in $MIGRATIONS; do h=$(sha256sum "$RUN/src/migrations/$f" | cut -d' ' -f1); [ "$h" = "${PIN[$f]}" ] || die "migration $f hash mismatch"; ok "$f ${h:0:12}…"; done
say "Cloudflare identity and live baseline (read-only)"
WR whoami >"$RUN/whoami.txt" 2>>"$RUN/wrangler.err" || true; grep -q "$CLOUDFLARE_ACCOUNT_ID" "$RUN/whoami.txt" || die "login does not include account INFINICUS LLC ($CLOUDFLARE_ACCOUNT_ID). Run: npx wrangler login   (or export a scoped CLOUDFLARE_API_TOKEN)"
ok "authenticated for account ${CLOUDFLARE_ACCOUNT_ID:0:8}…"
n=$(sql "SELECT count(*) AS n FROM schema_migrations" | jfield n); [ "$n" = 39 ] || die "expected 39 receipts (baseline after UAT-01/02 staging), found $n"
last=$(sql "SELECT max(version) AS v FROM schema_migrations" | jfield v); [ "$last" = 0039_contact_location.sql ] || die "last receipt is $last"
fk=$(sql "PRAGMA foreign_key_check" | jrows); [ "$fk" = "[]" ] || die "foreign key violations present: $fk"
nt=$(sql "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('publication_approvals','publication_reviews','publication_review_events','entry_lifecycle','entry_lifecycle_events','publication_approval_legacy','catalogue_versions_require_publication_approval')" | jfield n); [ "$nt" = 0 ] || die "0040/0041 objects already exist ($nt)"
sql "SELECT version,sha256 FROM schema_migrations ORDER BY version" | jrows >"$RUN/receipts-baseline.json"
node -e 'const fs=require("fs"),c=require("crypto");const r=JSON.parse(fs.readFileSync(process.argv[1]));const d=process.argv[2];let bad=[];for(const x of r){const p=d+"/"+x.version;if(!fs.existsSync(p)||c.createHash("sha256").update(fs.readFileSync(p)).digest("hex")!==x.sha256)bad.push(x.version)}if(bad.length){console.log("receipt/source mismatch: "+bad.join(","));process.exit(1)}' "$RUN/receipts-baseline.json" "$RUN/src/migrations" || die "an applied receipt differs from the pinned source bytes"
tb=$(sql "SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'" | jfield n); echo "$tb" >"$RUN/PRE_TABLES.txt"
ok "D1: 39 receipts equal the pinned source bytes, last 0039, 0 FK violations, no 0040/0041 objects, $tb user tables"
say "Reconciliation preview (read-only): what migration 0041 would approve from historical publication evidence"
sql "SELECT (SELECT count(*) FROM pcom_profiles) AS profiles,(SELECT count(*) FROM pcom_profiles p WHERE p.publication=1 AND EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=p.business_id)) AS would_reconcile,(SELECT count(*) FROM pcom_profiles p WHERE p.publication=1 AND NOT EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=p.business_id)) AS flag_only,(SELECT count(*) FROM pcom_profiles p WHERE p.publication=0 AND EXISTS(SELECT 1 FROM catalogue_versions v WHERE v.business_id=p.business_id)) AS withdrawn_with_versions,(SELECT count(*) FROM catalogues WHERE status='published') AS published_catalogues" | jrows | tee "$RUN/reconcile-preview.json"
lv=$(live_version); [ -n "$lv" ] || die "could not read the live Worker version"; echo "$lv" >"$RUN/BASELINE_VERSION.txt"
ok "live Worker version $lv at 100% recorded as the baseline (this is also the only forward-fix reference; never re-promote a version older than 0037)"
say "PREFLIGHT PASSED — run folder: $RUN"
echo "Before continuing: no tester signed in; a private encrypted/restricted location for $RUN; rotate-the-exposed-password plan noted."
