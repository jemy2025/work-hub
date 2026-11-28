#!/usr/bin/env bash
# Deploy Work Hub (one Cloudflare Worker + D1) to the gmail Cloudflare account.
#   ./scripts/deploy.sh app      → upload worker, enable workers.dev, set every-minute cron
#   ./scripts/deploy.sh schema   → create tables in D1 (safe to re-run)
#
# Needs a Cloudflare API token with Workers Scripts: Edit and D1: Edit.
# (In a Claude Code cloud session on the "work-hub" environment the proxy adds it.)
# Secrets come from environment variables, never from this repository:
#   SETUP_CODE, VAPID_PRIVATE_KEY
set -euo pipefail
cd "$(dirname "$0")/.."

ACCOUNT_ID="df8fa68b7be5439c85244e798665edbe"
SCRIPT="work-hub"
D1_ID="eba2e50b-a0e7-44bd-be68-af9a48b3f7da"
SITE_URL="https://work-hub.mylife2scool.workers.dev"
VAPID_PUBLIC_KEY="BF8ajBdt0vVxY3dQHbtTie9PzOGBlhZcV7tgwTyhaPXytaa4ujMI4kjUODj6liNvL5-x2uzm_dJK5_skxO--ygM"
API="https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID"
AUTH=()
if [ -n "${CLOUDFLARE_API_TOKEN:-}" ]; then AUTH=(-H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"); fi

check() { python3 -c "import json,sys;r=json.load(sys.stdin);print('ok' if r.get('success') else r.get('errors'));sys.exit(0 if r.get('success') else 1)"; }

case "${1:-}" in
  app)
    : "${SETUP_CODE:?set SETUP_CODE}"
    : "${VAPID_PRIVATE_KEY:?set VAPID_PRIVATE_KEY}"
    node build.mjs
    META=$(SETUP_CODE="$SETUP_CODE" VAPID_PRIVATE_KEY="$VAPID_PRIVATE_KEY" python3 - <<PY
import json, os
print(json.dumps({
  "main_module": "worker.js",
  "compatibility_date": "2025-09-01",
  "bindings": [
    {"type": "d1", "name": "DB", "id": "$D1_ID"},
    {"type": "plain_text", "name": "SITE_URL", "text": "$SITE_URL"},
    {"type": "plain_text", "name": "VAPID_PUBLIC_KEY", "text": "$VAPID_PUBLIC_KEY"},
    {"type": "secret_text", "name": "VAPID_PRIVATE_KEY", "text": os.environ["VAPID_PRIVATE_KEY"]},
    {"type": "secret_text", "name": "SETUP_CODE", "text": os.environ["SETUP_CODE"]},
  ],
}))
PY
)
    echo -n "upload: ";   curl -sS "${AUTH[@]}" -X PUT "$API/workers/scripts/$SCRIPT" \
      -F "metadata=$META;type=application/json" \
      -F 'worker.js=@dist/worker.js;type=application/javascript+module' | check
    echo -n "workers.dev: "; curl -sS "${AUTH[@]}" -X POST "$API/workers/scripts/$SCRIPT/subdomain" \
      -H 'Content-Type: application/json' -d '{"enabled":true,"previews_enabled":false}' | check
    echo -n "cron: ";     curl -sS "${AUTH[@]}" -X PUT "$API/workers/scripts/$SCRIPT/schedules" \
      -H 'Content-Type: application/json' -d '[{"cron":"* * * * *"}]' | check
    ;;
  schema)
    python3 -c "import json;print(json.dumps({'sql':open('schema.sql').read()}))" | \
      curl -sS "${AUTH[@]}" -X POST "$API/d1/database/$D1_ID/query" -H 'Content-Type: application/json' --data @- | check
    ;;
  *)
    echo "usage: $0 app|schema"; exit 1 ;;
esac
