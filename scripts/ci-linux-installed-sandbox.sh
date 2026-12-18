#!/bin/sh
# Installs the deb and checks the packaged app does not run with Chromium's sandbox off.
# Usage: scripts/ci-linux-installed-sandbox.sh
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$root"

sudo apt-get install -y ./release/*.deb
test -f /etc/apparmor.d/howdunnit

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/howdunnit-runtime-$(id -u)}"
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"
unset ELECTRON_RUN_AS_NODE
unset ELECTRON_DISABLE_SANDBOX

# argv0 is the installed binary. An exact --no-sandbox argument is the failure; --no-zygote-sandbox is not.
python_scan() {
  python3 - "$1" << 'PY'
import glob, sys
need_renderer = sys.argv[1] == 'renderer'
seen = 0
renderer = False
bad = []
for path in glob.glob('/proc/[0-9]*/cmdline'):
    try:
        data = open(path, 'rb').read()
    except OSError:
        continue
    args = [part.decode('utf-8', 'replace') for part in data.split(b'\0') if part]
    if not args or args[0] != '/opt/howdunnit/howdunnit':
        continue
    seen += 1
    if '--type=renderer' in args:
        renderer = True
    if '--no-sandbox' in args:
        bad.append(args)
if bad:
    raise SystemExit('sandbox off: ' + repr(bad))
if need_renderer and not renderer:
    raise SystemExit(2)
if seen == 0:
    raise SystemExit('no howdunnit process')
print('checked', seen)
PY
}

xvfb-run -a /usr/bin/howdunnit >/tmp/howdunnit-sandbox.out 2>/tmp/howdunnit-sandbox.err &
app_pid=$!
ready=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  if python_scan renderer; then
    ready=1
    break
  fi
  sleep 1
done
python_scan all
test "$ready" = 1
kill "$app_pid" 2>/dev/null || true
pkill -f /opt/howdunnit/howdunnit 2>/dev/null || true
sleep 1

refuse() {
  reason=$1
  shift
  set +e
  timeout 20 xvfb-run -a "$@" >/tmp/howdunnit-refuse.out 2>/tmp/howdunnit-refuse.err
  code=$?
  set -e
  test "$code" -ne 0
  grep -F "sandbox-off (${reason})" /tmp/howdunnit-refuse.err
  # The reasons the guard prints: sandbox-off (no-sandbox-flag) and sandbox-off (disable-sandbox-env).
  pkill -f /opt/howdunnit/howdunnit 2>/dev/null || true
}

refuse no-sandbox-flag /usr/bin/howdunnit --no-sandbox
ELECTRON_DISABLE_SANDBOX=1 refuse disable-sandbox-env /usr/bin/howdunnit

home_desktop="${HOME}/.local/share/applications/howdunnit.desktop"
rm -f "$home_desktop"
HOWDUNNIT_SETUP_NO_OPEN=1 npm run setup
test ! -e "$home_desktop"
