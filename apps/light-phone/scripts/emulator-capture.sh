#!/usr/bin/env bash
# Capture one screen of a running emulator as evidence: the PNG and the
# uiautomator XML of the same moment, into the app's git-ignored build dir.
#
#   scripts/emulator-capture.sh <label> [serial]
#
# Geometry claims are read from the XML (node bounds), never from the PNG: the
# screenshot shows what it looks like, the XML measures it.
set -euo pipefail

label="${1:?usage: emulator-capture.sh <label> [serial]}"
serial="${2:-${ANDROID_SERIAL:-emulator-5556}}"
adb_bin="${ADB:-$HOME/.local/share/light-tern-toolchain/android-sdk/platform-tools/adb}"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="$here/build/emulator/evidence"
mkdir -p "$out"

"$adb_bin" -s "$serial" exec-out screencap -p > "$out/$label.png"
"$adb_bin" -s "$serial" shell uiautomator dump /sdcard/ui.xml >/dev/null
"$adb_bin" -s "$serial" pull /sdcard/ui.xml "$out/$label.xml" >/dev/null
echo "$out/$label.png"
echo "$out/$label.xml"
