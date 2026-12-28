#!/usr/bin/env bash
# Installs the app and its instrumentation APK, runs the video, photo and keyboard tests on the
# connected emulator, and copies their outputs into app/build. Run from
# apps/android. Exits non-zero unless the run passed.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

mkdir -p app/build
rm -f app/build/video-*.txt
status=0

if ./gradlew :app:installDebug :app:installDebugAndroidTest; then
  # Play services updates and restarts itself on a fresh emulator. Android then also ends every
  # app that uses its font provider, ours included, which reads as a crash of the test.
  adb shell pm disable-user --user 0 com.google.android.gms || status=1
  # The default buffer keeps only the last seconds of a long test.
  adb logcat -G 16M || true
  adb logcat -c
  runner=no.cankode.justus.test/androidx.test.runner.AndroidJUnitRunner
  # The activity starts the worklet, so each test that opens it gets a process of its own.
  fullscreen=io.justus.app.video.FullscreenVideoTest
  shared=io.justus.app.video.SharedVideoTest
  for pick in "-e class $fullscreen" "-e class $shared" \
    "-e package io.justus.app.video,io.justus.app.photo,io.justus.app.keyboard -e notClass $fullscreen,$shared"; do
    # shellcheck disable=SC2086
    adb shell am instrument -w $pick "$runner" | tee app/build/video-instrument.txt
    cat app/build/video-instrument.txt >> app/build/video-all.txt
    # am instrument exits 0 even when tests fail, so read its output.
    if ! grep -qE 'OK \([1-9]' app/build/video-instrument.txt \
      || grep -qE 'FAILURES|Process crashed' app/build/video-instrument.txt; then
      status=1
      # The page and the backend say why they refused a video only in the whole log.
      adb logcat -b all -d > "app/build/video-failed-${pick##*.}.txt" || true
    fi
    # A killed process leaves no stack trace; the exit reason tells who ended it.
    if grep -q 'Process crashed' app/build/video-instrument.txt; then
      adb shell dumpsys activity exit-info no.cankode.justus >> app/build/video-exit-info.txt || true
    fi
  done
  adb shell pm enable --user 0 com.google.android.gms || true
else
  status=1
fi

# Pulled even when tests fail, so a failing run keeps its outputs.
adb exec-out run-as no.cankode.justus tar c -C files video-outputs \
  | tar x -C app/build || true
adb logcat -d -s JUSTUS_ANDROID TestRunner AndroidRuntime DEBUG VideoHost > app/build/video-logcat.txt || true
grep -E '(^|: )(VIDEO|HEIC) ' app/build/video-logcat.txt || true

exit "$status"
