#!/usr/bin/env bash
# Runs the end-to-end suite against the mock panel in both API modes.
set -e
cd "$(dirname "$0")/.."
for MODE in v3 legacy; do
  echo "================ MODE: $MODE ================"
  TMP=$(mktemp -d)
  MOCK_MODE=$MODE python3 -m uvicorn --app-dir tests mock_xui:app --port 9001 --log-level warning &
  MOCK_PID=$!
  export XR_ENV_FILE=/nonexistent DATABASE_URL="sqlite:///$TMP/t.db" SECRET_KEY=test-secret ADMIN_PATH=/secret-admin \
         XUI_URL=http://127.0.0.1:9001 SYNC_INTERVAL=3600 SUB_BASE_URL=""
  if [ "$MODE" = v3 ]; then export XUI_API_TOKEN=testtoken XUI_USERNAME=""; else export XUI_API_TOKEN="" XUI_USERNAME=admin XUI_PASSWORD=adminpass; fi
  python3 manage.py create-admin root rootpass123 >/dev/null
  APP_PORT=9002 APP_HOST=127.0.0.1 python3 manage.py run > "$TMP/app.log" 2>&1 &
  APP_PID=$!
  sleep 3
  if ADMIN_PATH=/secret-admin python3 tests/test_flow.py; then RC=0; else RC=1; tail -30 "$TMP/app.log"; fi
  kill $APP_PID $MOCK_PID 2>/dev/null || true
  wait 2>/dev/null || true
  [ $RC = 0 ] || exit 1
done
echo "ALL MODES PASSED"
