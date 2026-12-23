#!/bin/bash
# One-off: play-trace.sh <control|app>. Plays a video in a simulator and keeps what the Mac and the page do.
cd "$(dirname "$0")/.." || exit 1
WHAT=$1; O=$PWD/apps/ios/build/trace; mkdir -p "$O"
APP=apps/ios/build/dd/Build/Products/Debug-iphonesimulator/Justus.app
lim() { perl -e 'alarm shift; exec @ARGV' "$@"; }
note() { echo "$(date -u +%T) $*" >> "$O/phases.txt"; }
sim() { local n=$1; shift; lim "$n" xcrun simctl "$@" >> "$O/simctl.txt" 2>&1; note "simctl $1 -> $?"; }
look() {
  lim 40 top -l 2 -s 3 -n 12 -o cpu -stats pid,cpu,time,command > "$O/top.now"
  IDLE=$(awk '/^CPU usage/{v=$7} END{print int(v)}' "$O/top.now")
  { echo "LOOK $(date -u +%T) $1 idle $IDLE load $(sysctl -n vm.loadavg)"; awk '/^PID/{n++; next} n==2' "$O/top.now" | head -8; } >> "$O/cpu.txt"
}
halt() {
  lim 30 xcrun simctl shutdown "$UDID"; pkill -9 -x launchd_sim; pkill -9 -f RuntimeRoot
  note "simulator stopped: $1"
}
# The hard stop, whatever else hangs.
( sleep 1200; note "hard stop"; halt "20 min"; touch "$O/end" ) & GUARD=$!

{ xcodebuild -version; xcrun simctl list runtimes; echo "$UDID"; sysctl -n hw.ncpu hw.memsize; lim 30 system_profiler SPAudioDataType; } > "$O/machine.txt" 2>&1
look before
sim 180 boot "$UDID"; sim 240 bootstatus "$UDID"; note booted
QUIET=0; END=$((SECONDS + 240))
while [ $SECONDS -lt $END ] && [ $QUIET -lt 3 ]; do
  look settle; if [ "$IDLE" -gt 50 ]; then QUIET=$((QUIET + 1)); else QUIET=0; fi; sleep 5
done
note "settled=$QUIET idle=$IDLE"

note "$WHAT start"
if [ "$WHAT" = control ]; then
  lim 420 node apps/ios/plain-video/run.ts "$UDID" "$O/page.txt" > "$O/run.txt" 2>&1 & PID=$!
else
  lim 720 node apps/ios/scripts/play-video.ts "$UDID" $APP > "$O/run.txt" 2>&1 & PID=$!
fi
TURN=0
while kill -0 $PID 2> /dev/null; do
  look "$WHAT"
  [ "$WHAT" = app ] && cp apps/ios/build/play-video/page.txt "$O/page.txt" 2> /dev/null
  [ $((TURN % 3)) = 0 ] && lim 30 xcrun simctl io "$UDID" screenshot "$O/screen-$(date -u +%H%M%S).png" > /dev/null 2>&1
  TURN=$((TURN + 1)); sleep 3
done
wait $PID; CODE=$?
if [ "$WHAT" = app ]; then cp apps/ios/build/play-video/{page.txt,played.png,broken.png} "$O/" 2> /dev/null; fi
note "$WHAT exit $CODE"
lim 90 xcrun simctl spawn "$UDID" log show --last 8m --info --style compact --predicate \
  'process == "Justus" OR process == "PlainVideo" OR process CONTAINS "WebKit"' > "$O/system.txt" 2>&1
note "log -> $?"
halt done
sleep 10; look off
kill $GUARD; echo $CODE > "$O/code"; touch "$O/end"
