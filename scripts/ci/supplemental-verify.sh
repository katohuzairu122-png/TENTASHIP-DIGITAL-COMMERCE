#!/usr/bin/env bash
# Supplemental verification only; never attach live runtime credentials.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
provider="${1:-}"
case "$provider" in
  circleci) expected="${CIRCLE_SHA1:-}" ;;
  azure) expected="${BUILD_SOURCEVERSION:-}" ;;
  *) echo "Usage: $0 circleci|azure" >&2; exit 64 ;;
esac
actual="$(git rev-parse HEAD)"
[[ -n "$expected" && "$actual" == "$expected" ]] || { echo "Checkout SHA mismatch or missing provider SHA" >&2; exit 1; }
printf 'Supplemental CI provider=%s commit=%s\n' "$provider" "$actual"
for key in DATABASE_URL ADTECH_TEST_DATABASE_URL CLOUDFLARE_API_TOKEN CLOUDFLARE_API_KEY NEON_API_KEY STRIPE_SECRET_KEY JWT_ACCESS_SECRET TCDC_MFA_CUSTODY_KEY TCDC_STAGING_ACCESS_TOKEN; do
  if [[ -n "${!key:-}" ]]; then printf 'Unexpected runtime variable %s\n' "$key" >&2; exit 1; fi
done
export CI=true
export TCDC_ENV=test TCDC_HOST=127.0.0.1 PYTHONPATH=. PYTHONDONTWRITEBYTECODE=1
python -c 'import sys; assert sys.version_info[:2] == (3, 13), "Expected Python 3.13"'
python scripts/ipt01_source_guard.py
case "$provider" in
  circleci)
    python -m pip install --disable-pip-version-check -r requirements.txt
    python -m unittest discover -s tests -v
    python scripts/ipt03g_local_acceptance.py
    python scripts/pcom_b08_pilot.py
    ;;
  azure)
    node -e 'if (process.versions.node.split(".")[0] !== "22") throw new Error("Expected Node 22")'
    npm install --no-save --package-lock=false --ignore-scripts --no-audit --no-fund miniflare@4.20250404.0 esbuild@0.25.2 qrcode-generator@1.4.4 jsqr@1.4.0
    python scripts/cf_staging_reconcile_test.py
    node --test cloudflare/rehearsal/service-interval-d1.test.mjs cloudflare/rehearsal/service-rules-d1.test.mjs cloudflare/rehearsal/service-booking-d1.test.mjs cloudflare/rehearsal/png-integrity.test.mjs cloudflare/rehearsal/d1-runtime.test.mjs cloudflare/rehearsal/commercial-d1.test.mjs cloudflare/rehearsal/identity-publication-stock.test.mjs cloudflare/rehearsal/commerce-lifecycle.test.mjs cloudflare/rehearsal/finance-governance.test.mjs cloudflare/rehearsal/order-allocation.test.mjs cloudflare/rehearsal/order-submit.test.mjs cloudflare/rehearsal/delivery-variants.test.mjs cloudflare/rehearsal/booking-quote.test.mjs cloudflare/rehearsal/licence-mfa.test.mjs cloudflare/rehearsal/institutional-enrollment.test.mjs cloudflare/rehearsal/application-d1.test.mjs cloudflare/rehearsal/order-http.test.mjs cloudflare/rehearsal/authoring-http.test.mjs cloudflare/rehearsal/governance-security.test.mjs cloudflare/rehearsal/expiry-jobs.test.mjs cloudflare/rehearsal/native-worker.test.mjs cloudflare/rehearsal/infrastructure-recovery.test.mjs cloudflare/rehearsal/staging-access.test.mjs
    ;;
esac
printf 'Supplemental verification PASS (%s, %s)\n' "$provider" "$actual"
