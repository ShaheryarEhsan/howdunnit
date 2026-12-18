#!/bin/sh
# Installs the deb and checks the packaged app does not run with Chromium's sandbox off.
# Usage: scripts/ci-linux-installed-sandbox.sh
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$root"

ready=0
app_pid=

dump_logs() {
  echo '--- /tmp/howdunnit-sandbox.out ---'
  cat /tmp/howdunnit-sandbox.out 2>/dev/null || true
  echo '--- /tmp/howdunnit-sandbox.err ---'
  cat /tmp/howdunnit-sandbox.err 2>/dev/null || true
  echo '--- /tmp/howdunnit-refuse.out ---'
  cat /tmp/howdunnit-refuse.out 2>/dev/null || true
  echo '--- /tmp/howdunnit-refuse.err ---'
  cat /tmp/howdunnit-refuse.err 2>/dev/null || true
  if [ "$ready" != 1 ]; then
    echo '--- /proc cmdline ---'
    python3 - << 'PY' || true
import glob, os
binary = '/opt/howdunnit/howdunnit'
for path in glob.glob('/proc/[0-9]*/cmdline'):
    pid = path.split('/')[2]
    try:
        data = open(path, 'rb').read()
    except OSError:
        continue
    args = [part.decode('utf-8', 'replace') for part in data.split(b'\0') if part]
    if not args:
        continue
    try:
        ours = os.path.realpath(f'/proc/{pid}/exe') == binary
    except OSError:
        ours = args[0] in (binary, '/usr/bin/howdunnit')
    if ours or 'howdunnit' in args[0]:
        print(pid, args)
PY
  fi
}

trap 'status=$?; if [ "$status" -ne 0 ]; then dump_logs; fi' EXIT

sudo apt-get install -y ./release/*.deb
test -f /etc/apparmor.d/howdunnit

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/howdunnit-runtime-$(id -u)}"
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"
unset ELECTRON_RUN_AS_NODE
unset ELECTRON_DISABLE_SANDBOX

# The deb links /usr/bin/howdunnit at /opt/howdunnit/howdunnit, so argv[0] is the symlink.
# Match the real executable. --no-sandbox and --no-sandbox=<value> are the failure; --no-zygote-sandbox is not.
python_scan() {
  python3 - "$1" << 'PY'
import glob, os
binary = '/opt/howdunnit/howdunnit'
seen = 0
renderer = False
bad = []
for path in glob.glob('/proc/[0-9]*/cmdline'):
    pid = path.split('/')[2]
    try:
        data = open(path, 'rb').read()
    except OSError:
        continue
    args = [part.decode('utf-8', 'replace') for part in data.split(b'\0') if part]
    if not args:
        continue
    # Chromium children replace cmdline with one space-separated string and no NULs.
    tokens = args[0].split() if len(args) == 1 and ' ' in args[0] else args
    try:
        ours = os.path.realpath(f'/proc/{pid}/exe') == binary
    except OSError:
        ours = tokens[0] in (binary, '/usr/bin/howdunnit')
    if not ours:
        continue
    seen += 1
    if '--type=renderer' in tokens:
        renderer = True
    if any(t == '--no-sandbox' or t.startswith('--no-sandbox=') for t in tokens):
        bad.append(tokens)
if bad:
    raise SystemExit('sandbox off: ' + repr(bad))
if seen == 0 or not renderer:
    raise SystemExit('no howdunnit process' if seen == 0 else 2)
print('checked', seen)
PY
}

stop_app() {
  if [ -n "$app_pid" ]; then
    kill "$app_pid" 2>/dev/null || true
  fi
  pkill -x howdunnit 2>/dev/null || true
}

xvfb-run -a /usr/bin/howdunnit >/tmp/howdunnit-sandbox.out 2>/tmp/howdunnit-sandbox.err &
app_pid=$!
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  if python_scan renderer; then
    ready=1
    break
  fi
  sleep 1
done
python_scan all
test "$ready" = 1
stop_app
sleep 1

if ! command -v xwininfo >/dev/null; then
  sudo apt-get update
  sudo apt-get install -y x11-utils
fi

refuse() {
  reason=$1
  shift
  set +e
  # The dialog is an X11 window on the xvfb display. A non-zero exit alone is not the check.
  timeout 20 xvfb-run -a sh -c '
    exec "$@" >/tmp/howdunnit-refuse.out 2>/tmp/howdunnit-refuse.err &
    child=$!
    seen=0
    i=0
    while [ "$i" -lt 40 ]; do
      if xwininfo -root -tree 2>/dev/null | grep -F Howdunnit >/dev/null; then
        seen=1
        break
      fi
      i=$((i + 1))
      sleep 0.25
    done
    kill "$child" 2>/dev/null || true
    wait "$child" 2>/dev/null || true
    test "$seen" = 1
  ' _ "$@"
  code=$?
  set -e
  test "$code" -eq 0
  grep -F "sandbox-off (${reason})" /tmp/howdunnit-refuse.err
  pkill -x howdunnit 2>/dev/null || true
}

refuse no-sandbox-flag /usr/bin/howdunnit --no-sandbox
refuse no-sandbox-flag /usr/bin/howdunnit -no-sandbox
ELECTRON_DISABLE_SANDBOX=1 refuse disable-sandbox-env /usr/bin/howdunnit
ELECTRON_DISABLE_SANDBOX= refuse disable-sandbox-env /usr/bin/howdunnit

home_desktop="${HOME}/.local/share/applications/howdunnit.desktop"
rm -f "$home_desktop"
HOWDUNNIT_SETUP_NO_OPEN=1 npm run setup
test ! -e "$home_desktop"
dpkg -s howdunnit
