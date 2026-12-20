#!/usr/bin/env bash
# CircleCI extended verification. Disposable local data only; no deployment or live credentials.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
mode="${1:-}"
case "$mode" in native|browser) ;; *) echo 'Usage: commerce-extended-verify.sh native|browser' >&2; exit 64;; esac
actual="$(git rev-parse HEAD)"
[[ -n "${CIRCLE_SHA1:-}" && "$actual" == "$CIRCLE_SHA1" ]] || { echo 'Checkout SHA mismatch or missing provider SHA' >&2; exit 1; }
for key in DATABASE_URL ADTECH_TEST_DATABASE_URL CLOUDFLARE_API_TOKEN CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL CF_API_TOKEN CF_API_KEY CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET NEON_API_KEY STRIPE_SECRET_KEY JWT_ACCESS_SECRET TCDC_MFA_CUSTODY_KEY TCDC_STAGING_ACCESS_TOKEN; do
  if [[ -n "${!key:-}" ]]; then printf 'Unexpected runtime variable %s\n' "$key" >&2; exit 1; fi
done
export CI=true TCDC_ENV=test TCDC_HOST=127.0.0.1 PYTHONPATH=. PYTHONDONTWRITEBYTECODE=1
unset TCDC_D1_BROWSER
printf 'Extended verification mode=%s commit=%s\n' "$mode" "$actual"
python scripts/ipt01_source_guard.py
# Use the existing Python image and Node 22, matching the authoritative GitHub
# workflows. Resolve the current 22.x Linux release from the official checksums
# manifest; validate the archive before extracting it. No global install.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
case "$(uname -m)" in x86_64) arch=x64;; aarch64) arch=arm64;; *) echo 'Unsupported architecture' >&2; exit 1;; esac
base=https://nodejs.org/dist/latest-v22.x
curl --fail --silent --show-error --location "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
line="$(awk -v arch="$arch" '$2 ~ ("^node-v22\\.[0-9]+\\.[0-9]+-linux-" arch "\\.tar\\.xz$") {print $1"  "$2}' "$tmp/SHASUMS256.txt")"
[[ "$(printf '%s\n' "$line" | wc -l)" == 1 && "$line" =~ ^[0-9a-f]{64}[[:blank:]]+node-v22\.[0-9]+\.[0-9]+-linux-(x64|arm64)\.tar\.xz$ ]] || { echo 'Invalid Node 22 checksum entry' >&2; exit 1; }
archive="${line##* }"
# Pin the download URL to the resolved release to avoid a moving-tag race.
version="${archive#node-}"; version="${version%-linux-$arch.tar.xz}"
curl --fail --silent --show-error --location "https://nodejs.org/dist/$version/$archive" -o "$tmp/$archive"
(cd "$tmp"; printf '%s\n' "$line" | sha256sum --check --strict; tar -xJf "$archive")
export PATH="$tmp/${archive%.tar.xz}/bin:$PATH"
node -e 'if (process.versions.node.split(".")[0] !== "22") throw new Error("Expected Node 22")'
node --version
python --version
npm install --no-save --package-lock=false --ignore-scripts --no-audit --no-fund miniflare@4.20250404.0 esbuild@0.25.2 qrcode-generator@1.4.4 jsqr@1.4.0
if [[ "$mode" == native ]]; then
  python scripts/cf_staging_reconcile_test.py
  # Covers the existing D1 acceptance suite plus atomic compatibility.
  # All checked-in runtime tests are included, rather than a drifting subset.
  node --test cloudflare/rehearsal/*.test.mjs
else
  python -m pip install --disable-pip-version-check -r requirements.txt playwright==1.51.0
  if [[ -f cloudflare/rehearsal/attendance-browser.test.mjs ]]; then
    python -m playwright install --with-deps chromium firefox webkit
  else
    python -m playwright install --with-deps chromium
  fi
  CHROMIUM_PATH="$(python -c 'from playwright.sync_api import sync_playwright; p=sync_playwright().start(); print(p.chromium.executable_path); p.stop()')"
  export CHROMIUM_PATH
  test -x "$CHROMIUM_PATH"
  failures=0
  for entry in pcom_b03_final_browser pcom_b05_browser pcom_b06_browser pcom_b07_browser com_mvp_release_browser; do
    if ! python "scripts/$entry.py"; then
      printf 'Browser acceptance failed: %s\n' "$entry" >&2
      failures=$((failures+1))
    fi
  done
  export TCDC_D1_BROWSER=1
  if ! node --test cloudflare/rehearsal/order-http.test.mjs; then failures=$((failures+1)); fi
  # Attendance browser is an existing optional branch-specific suite.
  if [[ -f cloudflare/rehearsal/attendance-browser.test.mjs ]]; then
    for engine in chromium firefox webkit; do
      printf 'Attendance browser engine: %s\n' "$engine"
      if ! TCDC_BROWSER="$engine" TCDC_EVIDENCE_DIR="$tmp/attendance-$engine" node --test cloudflare/rehearsal/attendance-browser.test.mjs; then failures=$((failures+1)); fi
    done
  fi
  [[ "$failures" == 0 ]] || { printf '%s browser suite(s) failed\n' "$failures" >&2; exit 1; }
fi
printf 'Extended verification PASS (%s, %s)\n' "$mode" "$actual"
