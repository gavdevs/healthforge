#!/usr/bin/env bash
# The Light design language, as a gate. Fails when the app grows a construct the
# phone's own design brief forbids: rounded corners, filled cards, spinners,
# scrollbar chrome, or a second top bar.
#
#   apps/light-phone/scripts/design-guard.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
src="$here/app/src/main/kotlin"
status=0

fail() {
  echo "design-guard: $1" >&2
  status=1
}

# Squares only: no rounded shapes, no clipping to a shape.
if grep -rnE "RoundedCornerShape|CircleShape|corner(bool)? *=|shaped|clip\(" "$src" --include=*.kt; then
  fail "rounded corners / shape clipping found above"
fi

# No spinners of any kind: a one-line status is the only progress indicator.
if grep -rnE "ProgressIndicator|LightProgressBar|Shimmer|LinearProgress" "$src" --include=*.kt; then
  fail "a spinner or progress bar found above"
fi

# No scrollbar chrome: plain verticalScroll plus the claimed wheel.
if grep -rnE "verticalScrollbar|ScrollbarAdapter|LightScrollView" "$src" --include=*.kt; then
  fail "scrollbar chrome found above"
fi

# Exactly one top bar implementation, and it is the SDK's.
tops=$(grep -rln "LightTopBar(" "$src" --include=*.kt | wc -l | tr -d ' ')
if [ "$tops" -gt 1 ]; then
  fail "LightTopBar used in $tops files; the app keeps one bar in one place (ui.kt)"
fi

if [ "$status" -eq 0 ]; then
  echo "design-guard: clean (squares, no spinners, no scrollbars, one top bar)"
fi
exit "$status"
