#!/usr/bin/env bash
# Installs the app and its instrumentation APK, runs the video tests on the
# connected emulator, and copies their outputs into app/build. Run from
# apps/android. Exits non-zero unless the run passed.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

mkdir -p app/build
status=0

if ./gradlew :app:installDebug :app:installDebugAndroidTest; then
  adb logcat -c
  adb shell am instrument -w -e package io.justus.app.video \
    no.cankode.justus.test/androidx.test.runner.AndroidJUnitRunner \
    | tee app/build/video-instrument.txt
  # am instrument exits 0 even when tests fail, so read its output.
  grep -q 'OK (' app/build/video-instrument.txt || status=1
  grep -qE 'FAILURES|Process crashed' app/build/video-instrument.txt && status=1
else
  status=1
fi

# Pulled even when tests fail, so a failing run keeps its outputs.
adb exec-out run-as no.cankode.justus tar c -C files video-outputs \
  | tar x -C app/build || true
adb logcat -d -s JUSTUS_ANDROID TestRunner AndroidRuntime > app/build/video-logcat.txt || true
grep -E '(^|: )VIDEO ' app/build/video-logcat.txt || true

exit "$status"
