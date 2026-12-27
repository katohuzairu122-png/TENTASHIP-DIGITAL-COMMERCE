#!/usr/bin/env bash
# TCDC encrypted offline backup — SEAL. Encrypts a backup file (D1 SQL export or an R2 object archive) to an age PUBLIC key,
# so the private key never has to exist on the machine that makes the backup. Writes the ciphertext and a manifest of hashes.
# Usage: seal.sh <backup-file> <recipient-public-key-file> <output-dir>
set -euo pipefail
in="${1:?backup file}"; rcpt="${2:?age recipient file (public key)}"; out="${3:?output dir}"
command -v age >/dev/null || { echo "STOP: age is not installed (https://github.com/FiloSottile/age)" >&2; exit 1; }
[ -f "$in" ] || { echo "STOP: no such file" >&2; exit 1; }
grep -q '^age1' "$rcpt" || { echo "STOP: recipient file must contain an age public key (age1...)" >&2; exit 1; }
grep -qi 'AGE-SECRET-KEY' "$rcpt" && { echo "STOP: that file holds a PRIVATE key; give only the public key" >&2; exit 1; }
mkdir -p "$out"; base="$(basename "$in")"; enc="$out/$base.age"
[ -e "$enc" ] && { echo "STOP: $enc already exists (never overwrite a sealed backup)" >&2; exit 1; }
plain=$(sha256sum "$in" | cut -d' ' -f1); size=$(wc -c < "$in")
age -R "$rcpt" -o "$enc" "$in"
cipher=$(sha256sum "$enc" | cut -d' ' -f1)
printf '{"file":"%s","plaintext_sha256":"%s","plaintext_bytes":%s,"ciphertext_sha256":"%s","sealed_at":"%s","tool":"age"}\n' \
  "$base" "$plain" "$size" "$cipher" "$(date -u +%FT%TZ)" > "$enc.manifest.json"
echo "sealed: $enc"; echo "manifest: $enc.manifest.json"
