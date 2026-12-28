#!/usr/bin/env bash
# Installs the app and its instrumentation APK and runs the photo and keyboard tests on the connected
# emulator: each Android version writes the HDR layer of a JPEG, and shows the keyboard, in its own way. Run from
# apps/android. Exits non-zero unless the run passed.
#
# Usage: photo-tests.sh [test classes to run alone, with commas between]
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

install() { ./gradlew :app:installDebug :app:installDebugAndroidTest; }
# Only for the trial: Android 17's emulator can restart its services soon after it starts.
for try in 1 2 3 4; do
  install && break
  if [ "$try" = 4 ]; then exit 1; fi
  sleep 30
done
pick="-e package io.justus.app.photo,io.justus.app.keyboard"
if [ $# -gt 0 ]; then pick="-e class $1"; fi
sdk=$(adb shell getprop ro.build.version.sdk | tr -d '\r')
name=$sdk${EMULATOR_NOTE:+-$EMULATOR_NOTE}
out=app/build/video-photos-android-$name.txt
runner=no.cankode.justus.test/androidx.test.runner.AndroidJUnitRunner
adb logcat -G 16M || true

# Only for the trial: how often a photo fails just after a restart, and which files convert.
after_boot() {
  local log="app/build/video-boot-$name-$1.txt"
  adb reboot
  timeout 60 adb wait-for-disconnect || return
  timeout 300 adb wait-for-device shell \
    'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 1; done' || return
  adb logcat -G 16M || true
  adb shell am instrument -w -e class "io.justus.app.photo.HeicCompareTest#afterBoot" -e afterBoot 1 "$runner"
  adb logcat -b all -d > "$log" || true
  echo "$name restart $1: $(grep -cE 'Fatal signal.*surfaceflinger' "$log") crashes of the screen's own service"
  echo "$name restart $1: $(grep -cE ' BOOT .*: made at' "$log") made, $(grep -cE ' BOOT .*: (cannot|later) at' "$log") not"
  grep -hE ' BOOT .*(: (cannot|later) at| failed, from)' "$log" | sed "s/^/$name restart $1: /" | (head -20; tail -4) || true
}
if [ "$sdk" -ge 37 ]; then
  if [ "${EMULATOR_NOTE:-}" = three-buttons ]; then
    # The bar for gestures looks at the screen's colours, which ends the screen's service in this emulator.
    for _ in 1 2 3 4 5 6; do
      adb shell cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton && break
      sleep 10
    done
  fi
  for restart in 1 2 3; do after_boot "$restart"; done
fi
# When the screen's service ends, the whole system starts again.
wait_for_system() {
  for _ in $(seq 60); do
    adb shell service check activity | grep -q ': found' && adb shell pm path android | grep -q package: && return
    sleep 2
  done
}
wait_for_system
adb logcat -c
adb shell am instrument -w -e class "io.justus.app.photo.HeicCompareTest#compare" "$runner"
adb logcat -b all -d > "app/build/video-compare-$name.txt" || true
grep -hE 'COMPARE .*: (made|cannot|later)' "app/build/video-compare-$name.txt" | sed "s/^/$name /" || true

for _ in 1 2 3; do
  wait_for_system
  adb logcat -c
  # shellcheck disable=SC2086
  adb shell am instrument -w $pick "$runner" | tee "$out"
  # Only the emulator's own restart is a reason to run them again, never a test that failed.
  grep -qE 'System has crashed|IActivityManager' "$out" || break
done
adb logcat -b all -d > "app/build/video-full-$name.txt" || true
adb logcat -d -s JUSTUS_ANDROID TestRunner AndroidRuntime >> "$out" || true
# am instrument exits 0 even when tests fail, so read its output.
grep -E '(^|: )HEIC ' "$out" || true
grep -qE 'OK \([1-9]' "$out" && ! grep -qE 'FAILURES|Process crashed' "$out"
