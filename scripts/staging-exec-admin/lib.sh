# shellcheck shell=bash
# Shared settings for the OWNER-RUN institutional administrator tool (restricted staging only). Sourced by admin.sh; never run directly.
# Nothing here reads or prints a secret. One-time secrets are generated locally, printed once and never written to Git.
set -euo pipefail
export CLOUDFLARE_ACCOUNT_ID=b0ca727d821092e2e14720223ac07edb      # INFINICUS LLC
export DB_NAME=tentaship-commerce-db-staging
export HOST=commerce-staging.tentaship.com
export WRANGLER_SEND_METRICS=false
export CI=1
ROOT="${TCDC_ADMIN_ROOT:-/d/TCDC-staging-admin}"                    # private working area outside the repository
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WR(){ npx --yes wrangler@4.176.0 "$@"; }
say(){ printf '\n== %s\n' "$*"; }
ok(){ printf '   OK   %s\n' "$*"; }
die(){ printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
confirm(){ local a; read -r -p "$1
Type $2 to continue (anything else aborts): " a; [ "$a" = "$2" ] || die "not confirmed; nothing was changed"; }
sql(){ WR d1 execute "$DB_NAME" --remote --json --command "$1" 2>>"$RUN/wrangler.err"; }
jrows(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=s.search(/^\[\s*$/m);const j=JSON.parse(s.slice(i));console.log(JSON.stringify(j[0].results))})'; }
