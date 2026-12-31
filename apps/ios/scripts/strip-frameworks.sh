#!/bin/bash
# Release builds only. Strips local and debug symbols from the prebuilt
# frameworks the app embeds (BareKit, the native addons). Xcode strips the app
# binary but not these. Runs as the last build phase of target Justus, after
# the SwiftPM binary and addons/*.xcframework are embedded (XcodeGen
# postBuildScripts). Exported symbols stay, so crash logs keep public names.
set -euo pipefail

if [ "${CONFIGURATION:-}" != "Release" ]; then
  echo "strip-frameworks: ${CONFIGURATION:-unset} build, nothing to strip"
  exit 0
fi

# Control for a launch check: SKIP_STRIP=YES leaves the frameworks as the linker built them.
if [ "${SKIP_STRIP:-NO}" = "YES" ]; then
  echo "strip-frameworks: SKIP_STRIP=YES, frameworks left unstripped"
  exit 0
fi

frameworks_dir="$TARGET_BUILD_DIR/$FRAMEWORKS_FOLDER_PATH"
if [ ! -d "$frameworks_dir" ]; then
  echo "strip-frameworks: no $frameworks_dir, nothing to strip"
  exit 0
fi

# Ad-hoc when the build has no identity. An unsigned build still signs ad hoc here:
# the linker's signature is stale after a strip, and arm64 kills a process that
# loads a page whose signature does not match.
identity="${EXPANDED_CODE_SIGN_IDENTITY:--}"
if [ -z "$identity" ] || [ "${CODE_SIGNING_ALLOWED:-YES}" = "NO" ]; then identity="-"; fi

shopt -s nullglob
count=0
for framework in "$frameworks_dir"/*.framework; do
  name="$(basename "$framework" .framework)"
  binary="$framework/$name"
  if [ ! -f "$binary" ]; then
    echo "error: strip-frameworks: $binary is missing" >&2
    exit 1
  fi

  before="$(wc -c < "$binary" | tr -d ' ')"
  xcrun strip -x -S "$binary"
  after="$(wc -c < "$binary" | tr -d ' ')"
  echo "strip-frameworks: $name $before -> $after bytes"
  count=$((count + 1))

  # Stripping changes the binary, which breaks the framework's seal: sign again,
  # keeping the bundle identifier, entitlements and flags. A failed sign or
  # verify exits the script (set -e), which fails the build.
  sign_args=(--force --sign "$identity" --preserve-metadata=identifier,entitlements,flags)
  if [ "$identity" != "-" ]; then sign_args+=(--timestamp); else sign_args+=(--timestamp=none); fi
  codesign "${sign_args[@]}" "$framework"
  codesign --verify --strict "$framework"
done

echo "strip-frameworks: $count framework(s) processed"
