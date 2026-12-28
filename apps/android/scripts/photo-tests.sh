#!/usr/bin/env bash
# Installs the app and its instrumentation APK and runs the photo and keyboard tests on the connected
# emulator: each Android version writes the HDR layer of a JPEG, and shows the keyboard, in its own way. Run from
# apps/android. Exits non-zero unless the run passed.
#
# Usage: photo-tests.sh [test classes to run alone, with commas between]
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

install() { ./gradlew :app:installDebug :app:installDebugAndroidTest; }
# Android 17's emulator can restart its services soon after it starts, which ends an install half way.
if ! install; then
  mkdir -p app/build
  adb logcat -b all -d > app/build/video-install-failed.txt || true
  sleep 60
  install || exit 1
fi
pick="-e package io.justus.app.photo,io.justus.app.keyboard"
if [ $# -gt 0 ]; then pick="-e class $1"; fi
sdk=$(adb shell getprop ro.build.version.sdk | tr -d '\r')
out=app/build/video-photos-android-$sdk.txt
runner=no.cankode.justus.test/androidx.test.runner.AndroidJUnitRunner
adb logcat -G 16M || true

# Only for the trial: how often a photo fails just after a restart, twice, and which files convert.
after_boot() {
  local log="app/build/video-boot-$sdk-$1.txt"
  adb reboot
  timeout 60 adb wait-for-disconnect || return
  timeout 300 adb wait-for-device shell \
    'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 1; done' || return
  adb logcat -G 16M || true
  adb shell am instrument -w -e class "io.justus.app.photo.HeicCompareTest#afterBoot" -e afterBoot 1 "$runner"
  adb logcat -b all -d > "$log" || true
  grep -hE ' BOOT ' "$log" | sed "s/^/$sdk restart $1: /" | (head -20; tail -4) || true
}
after_boot 1
after_boot 2
adb logcat -c
adb shell am instrument -w -e class "io.justus.app.photo.HeicCompareTest#compare" "$runner"
adb logcat -b all -d > "app/build/video-compare-$sdk.txt" || true
grep -hE 'COMPARE .*: (made|cannot|later)' "app/build/video-compare-$sdk.txt" | sed "s/^/$sdk /" || true

adb logcat -c
# shellcheck disable=SC2086
adb shell am instrument -w $pick \
  no.cankode.justus.test/androidx.test.runner.AndroidJUnitRunner | tee "$out"
adb logcat -b all -d > "app/build/video-full-$sdk.txt" || true
adb logcat -d -s JUSTUS_ANDROID TestRunner AndroidRuntime >> "$out" || true
# am instrument exits 0 even when tests fail, so read its output.
grep -E '(^|: )HEIC ' "$out" || true
grep -qE 'OK \([1-9]' "$out" && ! grep -qE 'FAILURES|Process crashed' "$out"
