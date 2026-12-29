#!/usr/bin/env bash
# Take the raw store captures (StoreCaptures.kt) on the emulator and pull them to apps/android/store-captures.
# Usage: bash scripts/store-captures.sh <adb serial> [phone|seven|ten|chromebook]   (run from apps/android)
# Large-screen profiles override the display size and density, and file their captures in a folder per form factor.
# The captures that were taken are pulled even when the run fails, so the artifact upload has them.
set -euo pipefail
serial="$1"
profile="${2:-phone}"
adb="adb -s $serial"
case "$profile" in
  phone) size=""; density=""; dir="" ;;
  seven) size=1080x1920; density=288; dir=sevenInchScreenshots ;;
  ten) size=1920x1080; density=240; dir=tenInchScreenshots ;;
  chromebook) size=1920x1080; density=200; dir=chromebookScreenshots ;;
  *) echo "usage: store-captures.sh <serial> [phone|seven|ten|chromebook]" >&2; exit 2 ;;
esac
log=/tmp/store-captures.log
./gradlew :app:assembleDebug :app:assembleDebugAndroidTest
$adb install -r -g app/build/outputs/apk/debug/app-debug.apk
$adb install -r -g app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
if [ -n "$size" ]; then
  trap '$adb shell wm size reset || true; $adb shell wm density reset || true' EXIT
  $adb shell wm size "$size"
  $adb shell wm density "$density"
fi
# A failed step does not stop the run; the result is read from the log below.
$adb shell am instrument -w -e class io.justus.app.StoreCaptures -e profile "$profile" \
  no.cankode.justus.test/androidx.test.runner.AndroidJUnitRunner | tee "$log" || true
passed=0
grep -q "^OK" "$log" && passed=1
# On failure, every level and buffer for the tags that show what the app and the system did (grep: no match is not an error).
if [ "$passed" = 0 ]; then
  $adb logcat -d -b all -v threadtime | grep -E " (ActivityManager|ActivityTaskManager|AndroidRuntime|DEBUG|libc|StoreCaptures)( |:)" || true
  $adb logcat -d -s StoreCaptures TestRunner AndroidRuntime || true
fi
# Pull whatever was captured, pass or fail.
rm -rf store-captures
$adb pull /sdcard/Android/data/no.cankode.justus/files/store-captures store-captures || echo "no captures on the device" >&2
if [ "$passed" = 0 ]; then
  echo "store captures failed: see the StoreCaptures lines in $log" >&2
  exit 1
fi
if [ -n "$dir" ]; then
  mkdir -p "store-captures/$dir"
  # Numbers follow the ids in store-listing.json: invite is 03_you_decide, settings is 04_app_lock, help is 05_help.
  # album and photo have no listing id, so they take the free slots 01 and 02.
  for pair in album:01 photo:02 invite:03 settings:04 help:05; do
    name=${pair%%:*}
    n=${pair##*:}
    mv "store-captures/$name.png" "store-captures/$dir/${n}_$name.png"
  done
  # The listing lane and the checker read the set from the metadata images folder, not from store-captures/.
  images="fastlane/metadata/android/en-US/images"
  rm -rf "$images/$dir"
  cp -R "store-captures/$dir" "$images/$dir"
fi
