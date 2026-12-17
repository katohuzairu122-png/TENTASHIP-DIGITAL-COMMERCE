#!/bin/sh
set -eu
image=tcdc-cf01-rehearsal
docker build -t "$image" .
id=''
cleanup() { if [ -n "$id" ]; then docker rm -f "$id" >/dev/null 2>&1 || true; fi; }
trap cleanup EXIT INT TERM
if docker run --rm --network none "$image"; then
  echo 'FAIL: unauthorized runtime started' >&2; exit 1
fi
if docker run --rm --network none -e TCDC_ENV=production -e CF_TCDC_SYNTHETIC=1 "$image"; then
  echo 'FAIL: production runtime started' >&2; exit 1
fi
id=$(docker run -d --network none --read-only --tmpfs /tmp:rw,nosuid,nodev,mode=1777 -e CF_TCDC_SYNTHETIC=1 "$image")
probe() {
  docker exec "$id" python -c 'import urllib.request; r=urllib.request.urlopen("http://127.0.0.1:8080"+__import__("sys").argv[1],timeout=3); assert r.status==200; print(r.read()[:100])' "$1"
}
n=0
until probe /health/ready; do
  n=$((n+1)); [ "$n" -lt 30 ] || { docker logs "$id"; exit 1; }; sleep 1
done
probe /health/live
probe /
probe /assets/discovery.js
docker restart -t 20 "$id" >/dev/null
n=0
until probe /health/ready; do
  n=$((n+1)); [ "$n" -lt 30 ] || { docker logs "$id"; exit 1; }; sleep 1
done
docker stop -t 20 "$id" >/dev/null
echo 'PASS synthetic container startup, HTTP, restart and shutdown; no public routing'
