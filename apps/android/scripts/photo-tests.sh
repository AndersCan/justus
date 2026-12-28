#!/usr/bin/env bash
# Installs the app and its instrumentation APK and runs the photo and keyboard tests on the connected
# emulator: each Android version writes the HDR layer of a JPEG, and shows the keyboard, in its own way. Run from
# apps/android. Exits non-zero unless the run passed.
#
# Usage: photo-tests.sh [test class to run alone]
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

./gradlew :app:installDebug :app:installDebugAndroidTest || exit 1
pick="-e package io.justus.app.photo,io.justus.app.keyboard"
if [ $# -gt 0 ]; then pick="-e class $1"; fi
out=app/build/video-photos-android-$(adb shell getprop ro.build.version.sdk | tr -d '\r').txt
adb logcat -c
# shellcheck disable=SC2086
adb shell am instrument -w $pick \
  no.cankode.justus.test/androidx.test.runner.AndroidJUnitRunner | tee "$out"
adb logcat -d -s JUSTUS_ANDROID TestRunner AndroidRuntime >> "$out" || true
# am instrument exits 0 even when tests fail, so read its output.
grep -E '(^|: )HEIC ' "$out" || true
grep -qE 'OK \([1-9]' "$out" && ! grep -qE 'FAILURES|Process crashed' "$out"
