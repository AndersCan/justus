#!/usr/bin/env bash
# Fails if the release mapping.txt is missing or empty, or the AAB has no
# native debug symbols for arm64-v8a (Play uses them to deobfuscate crashes).
# Usage: scripts/check-aab-symbols.sh <app.aab> <mapping.txt>
set -euo pipefail

archive="${1:?usage: check-aab-symbols.sh <app.aab> <mapping.txt>}"
mapping="${2:?usage: check-aab-symbols.sh <app.aab> <mapping.txt>}"

if [ ! -s "$mapping" ]; then
  echo "mapping.txt missing or empty at $mapping: is minifyEnabled on?" >&2
  exit 1
fi

entries="$(unzip -Z1 "$archive")"
count="$(printf "%s\n" "$entries" | grep -cE '^BUNDLE-METADATA/com\.android\.tools\.build\.debugsymbols/arm64-v8a/.+\.sym$' || true)"
if [ "$count" -eq 0 ]; then
  echo "no native debug symbols for arm64-v8a in $archive: is debugSymbolLevel set?" >&2
  exit 1
fi

echo "mapping.txt $(wc -c <"$mapping" | tr -d ' ') bytes; $count arm64-v8a .sym files"
