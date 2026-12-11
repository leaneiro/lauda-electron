#!/bin/bash
set -euo pipefail

DEB="$1"
EVIDENCE="$2"
DEBUG_PORT=9222
LOG=/tmp/app.log
SYSTEM="ubuntu-$(. /etc/os-release && echo "$VERSION_ID")"
PACKAGE="$(dpkg-deb -f "$DEB" Package)"

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq "$DEB" >/dev/null

DESKTOP_FILE="$(dpkg -L "$PACKAGE" | grep -m1 '^/usr/share/applications/.*\.desktop$')"
EXEC_LINE="$(sed -n 's/^Exec=//p' "$DESKTOP_FILE" | head -1 | sed 's/ %[a-zA-Z]//g')"
eval "set -- $EXEC_LINE"
APP="$1"

missing=$(ldd "$APP" "$(dirname "$APP")"/*.so | grep 'not found' || true)
if [ -n "$missing" ]; then
  echo "$SYSTEM: the package does not depend on these libraries:"
  echo "$missing"
  exit 1
fi

apt-get install -y -qq xvfb xauth >/dev/null
useradd --create-home tester
runuser -u tester -- env HOME=/home/tester xvfb-run -a "$@" --remote-debugging-port=$DEBUG_PORT >"$LOG" 2>&1 &

if ! /tools/node /installers/window-check.mjs $DEBUG_PORT "$EVIDENCE/$SYSTEM.png"; then
  echo "$SYSTEM: the window did not render. App log:"
  cat "$LOG"
  exit 1
fi
if grep -q "A JavaScript error occurred" "$LOG"; then
  echo "$SYSTEM: the main process threw. App log:"
  cat "$LOG"
  exit 1
fi
echo "$SYSTEM: the window rendered"
