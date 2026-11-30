#!/usr/bin/env bash
# Runs the unit tests, then every end-to-end suite against a fresh mock panel + fresh database:
#   v3 (3x-ui v3.7+ with HWID API), legacy (3x-ui v2), v3-nohwid (v3 older than 3.7.0)
set -e
cd "$(dirname "$0")/.."
echo "================ UNIT: migrations + accounting ================"
XR_ENV_FILE=/nonexistent SECRET_KEY=test python3 tests/test_units.py

run_suite(){ # $1 suite file, $2 mock mode, $3 hwid (1/0)
  local SUITE=$1 MODE=$2 HW=$3
  echo "================ $SUITE  MODE: $MODE  HWID: $HW ================"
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
  if ADMIN_PATH=/secret-admin MOCK_HWID=$HW python3 "tests/$SUITE"; then RC=0; else RC=1; tail -40 "$TMP/app.log"; fi
  if grep -q "Traceback\|unhandled error" "$TMP/app.log"; then echo "backend errors in log:"; grep -B2 -A12 "Traceback" "$TMP/app.log" | head -60; RC=1; fi
  kill $APP_PID $MOCK_PID 2>/dev/null || true
  wait 2>/dev/null || true
  [ $RC = 0 ] || exit 1
}

for MODE in v3 legacy; do run_suite test_flow.py $MODE 1; done
FX=$(mktemp -d)
FIXTURES=$FX/fixtures run_suite test_features.py v3 1
run_suite test_features.py legacy 1
run_suite test_features.py v3 0
echo "================ FRONTEND (real API responses) ================"
node tests/test_frontend.js "$FX/fixtures" "$FX/html"
python3 tests/check_html.py "$FX/html"
echo "================ UI END-TO-END (real scripts + real backend, all panel types) ================"
for C in "v3 1" "legacy 1" "v3 0"; do echo "---- UI: $C"; bash tests/run_ui.sh $C || exit 1; done
echo "ALL SUITES PASSED"
