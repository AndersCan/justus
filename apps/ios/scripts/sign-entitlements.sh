#!/bin/bash
# Signs an unsigned Release app ad hoc with app/justus.entitlements. `xcodebuild -exportArchive`
# reads the entitlements from that signature; an unsigned archive has none, and the App Store
# build would then open no web link. The embedded frameworks are signed already
# (strip-frameworks.sh), so only the app is signed here.
# Usage: sign-entitlements.sh <path to Justus.app>
set -euo pipefail

app="$1"
entitlements="$(cd "$(dirname "$0")/.." && pwd)/app/justus.entitlements"

codesign --force --sign - --timestamp=none --entitlements "$entitlements" "$app"
codesign --verify --strict --deep "$app"
"$(dirname "$0")/check-entitlements.sh" "$app"
