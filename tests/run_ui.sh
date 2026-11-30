#!/usr/bin/env bash
# Runs the UI end-to-end test against a fresh mock panel + fresh app. usage: tests/run_ui.sh <v3|legacy> <1|0> [static-dir-project-root]
set -e
cd "$(dirname "$0")/.."
MODE=${1:-v3} HW=${2:-1}
TMP=$(mktemp -d)
MOCK_MODE=$MODE MOCK_HWID=$HW python3 -m uvicorn --app-dir tests mock_xui:app --port 9001 --log-level warning &
MOCK_PID=$!
export XR_ENV_FILE=/nonexistent DATABASE_URL="sqlite:///$TMP/t.db" SECRET_KEY=test-secret ADMIN_PATH=/secret-admin \
       XUI_URL=http://127.0.0.1:9001 SYNC_INTERVAL=3600 ONLINE_INTERVAL=3600 HWID_SYNC_INTERVAL=0 SUB_BASE_URL=""
if [ "$MODE" = v3 ]; then export XUI_API_TOKEN=testtoken XUI_USERNAME=""; else export XUI_API_TOKEN="" XUI_USERNAME=admin XUI_PASSWORD=adminpass; fi
python3 manage.py create-admin root rootpass123 >/dev/null 2>&1
APP_PORT=9002 APP_HOST=127.0.0.1 python3 manage.py run > "$TMP/app.log" 2>&1 &
APP_PID=$!
sleep 3
RC=0
MOCK_MODE=$MODE MOCK_HWID=$HW node tests/test_ui_e2e.js || RC=1
if grep -q "Traceback\|unhandled error" "$TMP/app.log"; then echo "backend errors in log:"; grep -B2 -A12 "Traceback" "$TMP/app.log" | head -60; RC=1; fi
kill $APP_PID $MOCK_PID 2>/dev/null || true
wait 2>/dev/null || true
exit $RC
