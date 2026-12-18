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
  echo '--- /tmp/howdunnit-windows.txt ---'
  cat /tmp/howdunnit-windows.txt 2>/dev/null || true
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
  # A GTK dialog's title is often "Error" or "(has no name)", so the check is a new mapped window
  # and the absence of a renderer, not the word Howdunnit (the main window would match that).
  timeout 25 xvfb-run -a python3 - "$@" << 'PY'
import glob, os, re, subprocess, sys, time
args = sys.argv[1:]
binary = '/opt/howdunnit/howdunnit'

def tree():
    proc = subprocess.run(['xwininfo', '-root', '-tree'], capture_output=True, text=True)
    text = proc.stdout or ''
    ids = set()
    for line in text.splitlines():
        part = line.strip().split(' ', 1)[0]
        if part.startswith('0x'):
            ids.add(part)
    return ids, text

def mapped(text, wid):
    for line in text.splitlines():
        if wid not in line:
            continue
        # A 1x1 helper is not the error box. A dialog of any size is accepted separately.
        match = re.search(r'(\d+)x(\d+)\+', line)
        if match and int(match.group(1)) > 1 and int(match.group(2)) > 1:
            return True
    return False

def is_dialog(wid):
    prop = subprocess.run(['xprop', '-id', wid, '_NET_WM_WINDOW_TYPE'], capture_output=True, text=True)
    return 'DIALOG' in (prop.stdout or '')

before, _ = tree()
with open('/tmp/howdunnit-refuse.out', 'w') as out, open('/tmp/howdunnit-refuse.err', 'w') as err:
    child = subprocess.Popen(args, stdout=out, stderr=err)
seen = False
last = ''
for _ in range(40):
    ids, last = tree()
    for wid in ids - before:
        if is_dialog(wid) or mapped(last, wid):
            seen = True
            break
    if seen or child.poll() is not None:
        break
    time.sleep(0.25)
open('/tmp/howdunnit-windows.txt', 'w').write(last)

def tokens_of(pid):
    try:
        data = open(f'/proc/{pid}/cmdline', 'rb').read()
    except OSError:
        return []
    parts = [part.decode('utf-8', 'replace') for part in data.split(b'\0') if part]
    if len(parts) == 1 and ' ' in parts[0]:
        return parts[0].split()
    return parts

renderer = False
for path in glob.glob('/proc/[0-9]*/cmdline'):
    pid = path.split('/')[2]
    tokens = tokens_of(pid)
    if not tokens:
        continue
    try:
        ours = os.path.realpath(f'/proc/{pid}/exe') == binary
    except OSError:
        ours = tokens[0] in (binary, '/usr/bin/howdunnit')
    if ours and '--type=renderer' in tokens:
        renderer = True
child.kill()
child.wait()
if not seen or renderer:
    raise SystemExit(1)
PY
  code=$?
  set -e
  test "$code" -eq 0
  grep -F "sandbox-off (${reason})" /tmp/howdunnit-refuse.err
  pkill -x howdunnit 2>/dev/null || true
}

refuse no-sandbox-flag /usr/bin/howdunnit --no-sandbox
refuse no-sandbox-flag /usr/bin/howdunnit -no-sandbox
refuse no-sandbox-flag /usr/bin/howdunnit --no-sandbox=false
ELECTRON_DISABLE_SANDBOX=1 refuse disable-sandbox-env /usr/bin/howdunnit
ELECTRON_DISABLE_SANDBOX= refuse disable-sandbox-env /usr/bin/howdunnit

home_desktop="${HOME}/.local/share/applications/howdunnit.desktop"
rm -f "$home_desktop"
HOWDUNNIT_SETUP_NO_OPEN=1 npm run setup
test ! -e "$home_desktop"
dpkg -s howdunnit
