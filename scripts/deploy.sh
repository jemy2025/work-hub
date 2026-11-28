#!/usr/bin/env bash
# Deploy Work Hub to Cloudflare.
#   ./scripts/deploy.sh app        → website + API + Claude connector (Cloudflare Pages)
#   ./scripts/deploy.sh notifier   → every-minute notification worker (needs VAPID_PRIVATE_KEY)
#   ./scripts/deploy.sh schema     → create tables in D1 (safe to re-run)
#
# Needs CLOUDFLARE_API_TOKEN with: Pages Edit, D1 Edit, Workers Scripts Edit.
# (In a Claude Code cloud session the proxy adds the token automatically.)
set -euo pipefail
cd "$(dirname "$0")/.."

ACCOUNT_ID="6f3257e2925e1bbbb3162bcfc39cbbc8"
PAGES_PROJECT="work-hub"
D1_ID="50e48313-0e2d-4fd9-9ad6-3b951446df08"
NOTIFIER="work-hub-notifier"
SITE_URL="https://work-hub-0lb.pages.dev"
VAPID_PUBLIC_KEY="BF8ajBdt0vVxY3dQHbtTie9PzOGBlhZcV7tgwTyhaPXytaa4ujMI4kjUODj6liNvL5-x2uzm_dJK5_skxO--ygM"
API="https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID"
AUTH=()
if [ -n "${CLOUDFLARE_API_TOKEN:-}" ]; then AUTH=(-H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"); fi

check() { python3 -c "import json,sys;r=json.load(sys.stdin);print('ok' if r.get('success') else r.get('errors'));sys.exit(0 if r.get('success') else 1)"; }

case "${1:-}" in
  app)
    node build.mjs
    # Static files are embedded in _worker.js, so the manifest is empty.
    curl -sS "${AUTH[@]}" -X POST "$API/pages/projects/$PAGES_PROJECT/deployments" \
      -F 'manifest={}' -F 'branch=main' \
      -F '_worker.js=@dist/_worker.js;filename=_worker.js;type=application/javascript+module' | check
    ;;
  notifier)
    : "${VAPID_PRIVATE_KEY:?set VAPID_PRIVATE_KEY}"
    node build.mjs
    META=$(python3 - <<PY
import json
print(json.dumps({
  "main_module": "index.js",
  "compatibility_date": "2025-09-01",
  "bindings": [
    {"type": "d1", "name": "DB", "id": "$D1_ID"},
    {"type": "plain_text", "name": "SITE_URL", "text": "$SITE_URL"},
    {"type": "plain_text", "name": "VAPID_PUBLIC_KEY", "text": "$VAPID_PUBLIC_KEY"},
    {"type": "secret_text", "name": "VAPID_PRIVATE_KEY", "text": "$VAPID_PRIVATE_KEY"},
  ],
}))
PY
)
    curl -sS "${AUTH[@]}" -X PUT "$API/workers/scripts/$NOTIFIER" \
      -F "metadata=$META;type=application/json" \
      -F 'index.js=@dist/notifier/index.js;type=application/javascript+module' | check
    curl -sS "${AUTH[@]}" -X PUT "$API/workers/scripts/$NOTIFIER/schedules" \
      -H 'Content-Type: application/json' -d '[{"cron":"* * * * *"}]' | check
    ;;
  schema)
    npx wrangler d1 execute work-hub-db --remote --file schema.sql -y
    ;;
  *)
    echo "usage: $0 app|notifier|schema"; exit 1 ;;
esac
