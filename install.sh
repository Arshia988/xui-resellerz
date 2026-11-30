#!/usr/bin/env bash
# =====================================================================
#  3x-ui Reseller Panel - one-shot installer / manager for Ubuntu/Debian
#  Usage:
#     bash install.sh                 (interactive menu)
#     bash install.sh install         (install / reinstall)
#     bash install.sh update | uninstall | status | info | admin | restart | logs
#  Remote one-liner (after uploading the project to your GitHub repo):
#     bash <(curl -Ls https://raw.githubusercontent.com/<USER>/<REPO>/main/install.sh)
# =====================================================================
set -euo pipefail

XR_REPO="${XR_REPO:-https://github.com/Arshia988/xui-resellerz}"     # change after pushing the project
XR_BRANCH="${XR_BRANCH:-main}"
DIR=/opt/xui-reseller
SVC=xui-reseller
XUI_DB="${XUI_DB:-/etc/x-ui/x-ui.db}"
XUI_BIN=/usr/local/x-ui/x-ui

red(){ echo -e "\e[31m$*\e[0m"; }; green(){ echo -e "\e[32m$*\e[0m"; }; yellow(){ echo -e "\e[33m$*\e[0m"; }; blue(){ echo -e "\e[36m$*\e[0m"; }
die(){ red "✗ $*"; exit 1; }
ask(){ local p="$1" d="${2:-}" v; read -r -p "$p${d:+ [$d]}: " v </dev/tty || true; echo "${v:-$d}"; }
yesno(){ local v; v=$(ask "$1 (y/n)" "${2:-y}"); [[ "$v" =~ ^[Yy] ]]; }
rand(){ openssl rand -hex 16 | cut -c1-"${1:-10}"; }

[[ $EUID -eq 0 ]] || die "این اسکریپت باید با کاربر root اجرا شود (sudo -i)"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd || echo /tmp)"

# ---------------------------------------------------------------------
install_deps(){
  blue "→ نصب پیش‌نیازها ..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates tar sqlite3 openssl >/dev/null
  PY=""
  for c in python3.13 python3.12 python3.11 python3.10 python3; do
    if command -v "$c" >/dev/null && "$c" -c 'import sys; exit(0 if sys.version_info>=(3,10) else 1)'; then PY=$(command -v "$c"); break; fi
  done
  if [[ -z "$PY" ]]; then
    yellow "پایتون 3.10+ یافت نشد؛ نصب از deadsnakes ..."
    apt-get install -y -qq software-properties-common >/dev/null
    add-apt-repository -y ppa:deadsnakes/ppa >/dev/null
    apt-get update -qq && apt-get install -y -qq python3.11 python3.11-venv >/dev/null
    PY=$(command -v python3.11)
  fi
  local ver; ver=$("$PY" -c 'import sys;print(f"{sys.version_info[0]}.{sys.version_info[1]}")')
  apt-get install -y -qq "python${ver}-venv" >/dev/null 2>&1 || apt-get install -y -qq python3-venv >/dev/null
  green "✓ پایتون: $PY ($ver)"
}

fetch_source(){
  if [[ -f "$SRC_DIR/app/main.py" && -f "$SRC_DIR/requirements.txt" ]]; then
    SRC="$SRC_DIR"; return
  fi
  [[ "$XR_REPO" == *"<USER>"* ]] && die "سورس پروژه کنار اسکریپت پیدا نشد و XR_REPO تنظیم نشده است"
  blue "→ دانلود سورس از $XR_REPO ..."
  local t; t=$(mktemp -d)
  curl -fsSL "$XR_REPO/archive/refs/heads/$XR_BRANCH.tar.gz" | tar xz -C "$t" --strip-components=1 || die "دانلود ناموفق بود"
  SRC="$t"
}

copy_source(){
  mkdir -p "$DIR/data"
  # keep .env and data on update
  tar -C "$SRC" --exclude=.env --exclude=data --exclude=venv --exclude=__pycache__ -cf - . | tar -C "$DIR" -xf -
  chmod 700 "$DIR/data"
}

setup_venv(){
  blue "→ ساخت محیط پایتون و نصب کتابخانه‌ها ..."
  [[ -x "$DIR/venv/bin/python" ]] || "$PY" -m venv "$DIR/venv"
  "$DIR/venv/bin/pip" install -q --upgrade pip >/dev/null
  "$DIR/venv/bin/pip" install -q -r "$DIR/requirements.txt" || die "نصب کتابخانه‌ها ناموفق بود (اتصال به PyPI را بررسی کنید)"
  green "✓ کتابخانه‌ها نصب شدند"
}

fetch_font(){
  local f="$DIR/static/fonts/Vazirmatn[wght].woff2"
  [[ -s "$f" ]] && return
  curl -fsSL --max-time 25 -o "$f" "https://cdn.jsdelivr.net/npm/vazirmatn@33.0.3/fonts/webfonts/Vazirmatn%5Bwght%5D.woff2" 2>/dev/null \
   || curl -fsSL --max-time 25 -o "$f" "https://raw.githubusercontent.com/rastikerdar/vazirmatn/master/fonts/webfonts/Vazirmatn%5Bwght%5D.woff2" 2>/dev/null \
   || { rm -f "$f"; yellow "! فونت وزیرمتن دانلود نشد؛ از فونت سیستم استفاده می‌شود"; }
}

# Read 3x-ui settings straight from its sqlite DB (works for v2 and v3)
xui_setting(){ "$PY" - "$XUI_DB" "$1" <<'PY' 2>/dev/null || true
import sqlite3, sys
try:
    c = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
    r = c.execute("select value from settings where key=?", (sys.argv[2],)).fetchone()
    print(r[0] if r and r[0] is not None else "")
except Exception:
    pass
PY
}

detect_xui(){
  XUI_URL=""; SUB_BASE=""; XUI_TOKEN=""; XUI_CERT=""; XUI_KEY=""; PANEL_DOMAIN=""
  if [[ ! -f "$XUI_DB" ]]; then
    yellow "! دیتابیس 3x-ui در $XUI_DB پیدا نشد (اگر داکر است، مسیر را با XUI_DB=... بدهید)"
    return
  fi
  blue "→ خواندن تنظیمات پنل ثنایی ..."
  local port base listen cert key
  port=$(xui_setting webPort); base=$(xui_setting webBasePath); listen=$(xui_setting webListen)
  cert=$(xui_setting webCertFile); key=$(xui_setting webKeyFile)
  port=${port:-2053}; base=${base:-/}; [[ "$base" == /* ]] || base="/$base"; base="${base%/}"
  local host=127.0.0.1; [[ -n "$listen" && "$listen" != "0.0.0.0" && "$listen" != "::" ]] && host="$listen"
  local scheme=http; [[ -n "$cert" ]] && scheme=https
  XUI_URL="$scheme://$host:$port$base"
  XUI_CERT="$cert"; XUI_KEY="$key"
  [[ -n "$cert" ]] && PANEL_DOMAIN=$(openssl x509 -in "$cert" -noout -subject 2>/dev/null | sed -n 's/.*CN *= *\([^,/]*\).*/\1/p' || true)
  # subscription
  local suburi subport subpath subdomain subcert subenable
  suburi=$(xui_setting subURI); subport=$(xui_setting subPort); subpath=$(xui_setting subPath)
  subdomain=$(xui_setting subDomain); subcert=$(xui_setting subCertFile); subenable=$(xui_setting subEnable)
  if [[ -n "$suburi" ]]; then SUB_BASE="$suburi"
  elif [[ "$subenable" != "false" ]]; then
    subport=${subport:-2096}; subpath=${subpath:-/sub/}
    local sh=${subdomain:-${PANEL_DOMAIN:-$(curl -4 -fsS --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')}}
    local ss=http; [[ -n "$subcert" ]] && ss=https
    SUB_BASE="$ss://$sh:$subport$subpath"
  fi
  # API token (3x-ui v3)
  if [[ -x "$XUI_BIN" ]]; then
    XUI_TOKEN=$("$XUI_BIN" setting -getApiToken 2>/dev/null | grep -Eo '[A-Za-z0-9_\-]{24,}' | tail -1 || true)
  fi
  green "✓ آدرس پنل: $XUI_URL"
  [[ -n "$SUB_BASE" ]] && green "✓ آدرس سابسکریپشن: $SUB_BASE"
  [[ -n "$XUI_TOKEN" ]] && green "✓ توکن API نسخه ۳ پیدا شد"
}

write_env(){
  local f="$DIR/.env"
  if [[ -f "$f" ]] && ! yesno "فایل تنظیمات قبلی وجود دارد. دوباره پیکربندی شود؟" n; then return; fi
  detect_xui
  echo
  XUI_URL=$(ask "آدرس کامل پنل ثنایی (با webBasePath)" "$XUI_URL")
  [[ -n "$XUI_URL" ]] || die "آدرس پنل الزامی است"
  local user="" pass="" twofa=""
  if [[ -z "$XUI_TOKEN" ]]; then
    yellow "برای 3x-ui نسخه ۳: در پنل Settings → Security → API Token یک توکن با scope=admin بسازید."
    XUI_TOKEN=$(ask "توکن API (برای نسخه ۲ خالی بگذارید)" "")
  fi
  if [[ -z "$XUI_TOKEN" ]]; then
    user=$(ask "نام کاربری مدیر پنل ثنایی" "admin")
    read -r -s -p "رمز عبور مدیر پنل ثنایی: " pass </dev/tty; echo
    twofa=$(ask "Secret دو مرحله‌ای (در صورت فعال بودن 2FA، وگرنه خالی)" "")
  fi
  SUB_BASE=$(ask "آدرس پایه سابسکریپشن (مثال https://sub.domain.com:2096/sub/)" "$SUB_BASE")
  local port admin_path cert="" key="" secure=false
  port=$(ask "پورت پنل نمایندگی" "$(( (RANDOM % 20000) + 20000 ))")
  admin_path="/$(ask "مسیر مخفی پنل مدیر" "manage-$(rand 8)" | sed 's#^/*##; s#/*$##')"
  if [[ -n "$XUI_CERT" && -f "$XUI_CERT" ]] && yesno "از گواهی SSL پنل ثنایی ($PANEL_DOMAIN) برای HTTPS استفاده شود؟" y; then
    cert="$XUI_CERT"; key="$XUI_KEY"
  elif yesno "گواهی SSL دیگری دارید؟" n; then
    cert=$(ask "مسیر fullchain/cert" ""); key=$(ask "مسیر privkey" "")
  fi
  [[ -n "$cert" ]] && secure=true
  umask 077
  cat >"$f" <<EOF
# ---- 3x-ui connection ----
XUI_URL=$XUI_URL
XUI_API_MODE=auto
XUI_API_TOKEN=$XUI_TOKEN
XUI_USERNAME=$user
XUI_PASSWORD=$pass
XUI_2FA_SECRET=$twofa
XUI_VERIFY_TLS=false
SUB_BASE_URL=$SUB_BASE
LINK_HOST=${PANEL_DOMAIN}
# ---- reseller app ----
APP_HOST=0.0.0.0
APP_PORT=$port
ADMIN_PATH=$admin_path
SSL_CERT=$cert
SSL_KEY=$key
COOKIE_SECURE=$secure
TRUST_PROXY=false
SECRET_KEY=$(openssl rand -hex 32)
SESSION_HOURS=12
SYNC_INTERVAL=30
ONLINE_INTERVAL=10
HWID_SYNC_INTERVAL=600
STATS_TIMEZONE=Asia/Tehran
STATS_CALENDAR=jalali
USAGE_HOLD_ON_EMPTY=true
NEAR_EXPIRY_DAYS=3
NEAR_TRAFFIC_PERCENT=85
BRAND_NAME=پنل نمایندگی
EOF
  chmod 600 "$f"
  green "✓ تنظیمات در $f ذخیره شد"
}

create_admin(){
  local u p
  u=$(ask "نام کاربری مدیر اصلی پنل نمایندگی" "admin")
  p=$(ask "رمز عبور مدیر اصلی (حداقل ۸ کاراکتر)" "$(rand 14)")
  (cd "$DIR" && "$DIR/venv/bin/python" manage.py create-admin "$u" "$p")
  ADMIN_USER="$u"; ADMIN_PASS="$p"
}

install_service(){
  cat >/etc/systemd/system/$SVC.service <<EOF
[Unit]
Description=3x-ui Reseller Panel
After=network-online.target x-ui.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$DIR
ExecStart=$DIR/venv/bin/python $DIR/manage.py run
Restart=always
RestartSec=5
User=root
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ReadWritePaths=$DIR/data

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable -q $SVC
  systemctl restart $SVC
  local p; p=$(grep -E '^APP_PORT=' "$DIR/.env" | cut -d= -f2)
  if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then ufw allow "$p"/tcp >/dev/null && green "✓ پورت $p در فایروال باز شد"; fi
  install -m 755 "$DIR/install.sh" /usr/local/bin/xr-reseller
}

show_info(){
  [[ -f "$DIR/.env" ]] || die "پنل نصب نشده است"
  local port path cert host scheme=http
  port=$(grep -E '^APP_PORT=' "$DIR/.env" | cut -d= -f2); path=$(grep -E '^ADMIN_PATH=' "$DIR/.env" | cut -d= -f2)
  cert=$(grep -E '^SSL_CERT=' "$DIR/.env" | cut -d= -f2); [[ -n "$cert" ]] && scheme=https
  host=$(grep -E '^LINK_HOST=' "$DIR/.env" | cut -d= -f2)
  [[ -z "$host" ]] && host=$(curl -4 -fsS --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
  echo
  green "════════════════════════════════════════════════════"
  green " پنل نمایندگان : $scheme://$host:$port/"
  green " پنل مدیر اصلی : $scheme://$host:$port$path/"
  [[ -n "${ADMIN_USER:-}" ]] && green " مدیر: $ADMIN_USER   رمز: $ADMIN_PASS"
  green "════════════════════════════════════════════════════"
  echo " مدیریت: xr-reseller   |   لاگ: journalctl -u $SVC -f"
}

test_conn(){
  blue "→ تست اتصال به پنل ثنایی ..."
  (cd "$DIR" && "$DIR/venv/bin/python" manage.py test) && green "✓ اتصال برقرار است" \
    || yellow "! اتصال برقرار نشد. فایل $DIR/.env را اصلاح و سپس: systemctl restart $SVC"
}

do_install(){
  install_deps; fetch_source; copy_source; setup_venv; fetch_font; write_env
  test_conn
  if (cd "$DIR" && "$DIR/venv/bin/python" manage.py list-admins | grep -q .); then
    yesno "مدیر از قبل وجود دارد. مدیر جدید/تغییر رمز؟" n && create_admin
  else create_admin; fi
  install_service; sleep 2
  systemctl is-active -q $SVC && green "✓ سرویس اجرا شد" || { red "سرویس اجرا نشد:"; journalctl -u $SVC -n 30 --no-pager; }
  show_info
}

do_update(){
  [[ -d "$DIR" ]] || die "ابتدا نصب کنید"
  install_deps; fetch_source
  cp -a "$DIR/data" "/root/xui-reseller-backup-$(date +%Y%m%d%H%M%S)"
  copy_source; setup_venv; fetch_font
  blue "→ اعمال Migrationهای دیتابیس ..."
  systemctl stop $SVC 2>/dev/null || true
  (cd "$DIR" && "$DIR/venv/bin/python" manage.py migrate) || die "Migration ناموفق بود؛ پشتیبان دیتابیس در /root است"
  systemctl restart $SVC; green "✓ به‌روزرسانی انجام شد (پشتیبان در /root)"
}

do_uninstall(){
  yesno "پنل نمایندگی حذف شود؟ (پنل ثنایی و کاربران آن دست نمی‌خورد)" n || exit 0
  systemctl disable --now $SVC 2>/dev/null || true
  rm -f /etc/systemd/system/$SVC.service /usr/local/bin/xr-reseller; systemctl daemon-reload
  if yesno "دیتابیس نمایندگان هم حذف شود؟" n; then rm -rf "$DIR"; else
    mv "$DIR/data" "/root/xui-reseller-data-$(date +%s)" 2>/dev/null || true; rm -rf "$DIR"; fi
  green "✓ حذف شد"
}

menu(){
  echo; blue "  ── مدیریت پنل نمایندگی 3x-ui ──"
  echo "  1) نصب / نصب مجدد"; echo "  2) به‌روزرسانی"; echo "  3) وضعیت سرویس"; echo "  4) نمایش آدرس‌ها"
  echo "  5) ساخت/تغییر رمز مدیر"; echo "  6) تست اتصال به ثنایی"; echo "  7) راه‌اندازی مجدد"; echo "  8) مشاهده لاگ"; echo "  9) حذف"; echo "  0) خروج"
  case "$(ask "انتخاب" 1)" in
    1) do_install;; 2) do_update;; 3) systemctl status $SVC --no-pager;; 4) show_info;;
    5) PY=$DIR/venv/bin/python; create_admin; show_info;; 6) test_conn;; 7) systemctl restart $SVC && green "✓";;
    8) journalctl -u $SVC -n 100 --no-pager;; 9) do_uninstall;; *) exit 0;;
  esac
}

case "${1:-menu}" in
  install) do_install;; update) do_update;; uninstall) do_uninstall;; status) systemctl status $SVC --no-pager;;
  info) show_info;; admin) PY=$DIR/venv/bin/python; create_admin;; restart) systemctl restart $SVC;;
  logs) journalctl -u $SVC -f;; test) test_conn;; *) menu;;
esac
