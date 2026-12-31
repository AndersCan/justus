#!/usr/bin/env bash
# Fails if any LOAD segment of a 64-bit .so in the AAB is aligned below
# 0x4000 (16 KB), which Google Play rejects, or if BundleConfig.pb does not
# enable UncompressNativeLibraries (the phone would keep a second, extracted copy).
# Usage: READELF=llvm-readelf scripts/check-aab-page-size.sh <app.aab>
set -euo pipefail

archive="${1:?usage: check-aab-page-size.sh <app.aab>}"
readelf="${READELF:-llvm-readelf}"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT

unzip -q "$archive" -d "$dir"
fail=0
count=0

# BundleConfig.optimizations (field 2) .uncompress_native_libraries (field 2)
# .enabled (field 1, bool). Proto3 omits false, so an absent enabled is disabled.
if [ ! -f "$dir/BundleConfig.pb" ]; then
  echo "no BundleConfig.pb in $archive" >&2
  fail=1
else
  python3 -I - "$dir/BundleConfig.pb" <<'PY' || fail=1
import sys

def varint(b, i):
    v = s = 0
    while True:
        c = b[i]
        i += 1
        v |= (c & 0x7F) << s
        s += 7
        if c < 0x80:
            return v, i

def fields(b):
    i = 0
    while i < len(b):
        k, i = varint(b, i)
        if k & 7 == 0:
            v, i = varint(b, i)
        elif k & 7 == 2:
            n, i = varint(b, i)
            v, i = b[i:i + n], i + n
        else:
            raise ValueError("unexpected wire type %d" % (k & 7))
        yield k >> 3, v

data = open(sys.argv[1], "rb").read()
opt = [v for f, v in fields(data) if f == 2]
unc = [v for o in opt for f, v in fields(o) if f == 2]
enabled = any(f == 1 and v == 1 for u in unc for f, v in fields(u))
print("UncompressNativeLibraries enabled: %s" % ("true" if enabled else "false"))
if not enabled:
    print("  ^ UncompressNativeLibraries is not enabled in BundleConfig.pb", file=sys.stderr)
    sys.exit(1)
PY
fi
for abi in arm64-v8a x86_64; do
  for so in "$dir/base/lib/$abi"/*.so; do
    [ -e "$so" ] || continue
    count=$((count + 1))
    out="$("$readelf" -lW "$so")"
    aligns="$(printf "%s\n" "$out" | awk '$1 == "LOAD" { print $NF }')"
    if [ -z "$aligns" ]; then
      echo "$abi/$(basename "$so"): no LOAD segments" >&2
      fail=1
    fi
    while read -r align; do
      [ -n "$align" ] || continue
      echo "$abi/$(basename "$so") LOAD align $align"
      if [ $((align)) -lt $((0x4000)) ]; then
        echo "  ^ below 0x4000" >&2
        fail=1
      fi
    done <<< "$aligns"
  done
done

if [ "$count" -eq 0 ]; then
  echo "no 64-bit .so files found under base/lib" >&2
  exit 1
fi
exit "$fail"
