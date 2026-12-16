#!/bin/sh
# Runs the packed-native-module smoke test on Linux with a session keyring.
# Electron uses the basic_text safeStorage backend when it does not recognise a desktop, which is not a key store.
# Usage: scripts/ci-linux-smoke.sh <unpacked app folder>
set -eu
unpacked=${1:?Usage: scripts/ci-linux-smoke.sh <unpacked app folder>}
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$root"

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/howdunnit-runtime-$(id -u)}"
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"
if [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ]; then
  eval "$(dbus-launch --sh-syntax)"
fi
# The daemon stays locked unless this phrase is given. It exists only for this process.
eval "$(echo 'keyring' | gnome-keyring-daemon --replace --unlock --components=secrets --daemonize)"
export XDG_CURRENT_DESKTOP="${XDG_CURRENT_DESKTOP:-GNOME}"
export DESKTOP_SESSION="${DESKTOP_SESSION:-gnome}"
unset ELECTRON_RUN_AS_NODE
# The repo's Electron aborts on GitHub's Ubuntu image unless the sandbox helper is setuid.
# This process only loads the packed binding. It is not the installed app.
launch() {
  if [ -n "${DISPLAY:-}" ]; then
    npx electron --no-sandbox scripts/smoke-native-modules.mjs --unpacked="$unpacked"
  else
    xvfb-run -a npx electron --no-sandbox scripts/smoke-native-modules.mjs --unpacked="$unpacked"
  fi
}
launch
