#!/bin/bash
# One-off: which simulator setup leaves a hosted Mac quiet enough to play a video.
cd "$(dirname "$0")/.." || exit 1
O=apps/ios/build/trace; mkdir -p $O
APP=apps/ios/build/dd/Build/Products/Debug-iphonesimulator/Justus.app
lim() { perl -e 'alarm shift; exec @ARGV' "$@"; }
note() { echo "$(date -u +%T) $*" >> $O/phases.txt; }
sim() { local n=$1; shift; lim "$n" xcrun simctl "$@" >> $O/simctl.txt 2>&1; note "simctl $1 -> $?"; }
idle() { lim 40 top -l 2 -s 3 -n 12 -o cpu -stats pid,cpu,time,command > $O/top.now; awk '/^CPU usage/{v=$7} END{print int(v)}' $O/top.now; }
look() {
  local i; i=$(idle); IDLE=${i:-0}
  { echo "LOOK $(date -u +%T) $1 idle $IDLE load $(sysctl -n vm.loadavg)"; awk '/^PID/{n++; next} n==2' $O/top.now | head -10; } >> $O/cpu.txt
}
spin() {
  for name in SpringBoard apsd geod chronod diagnosticd; do
    for pid in $(pgrep -f "RuntimeRoot.*/$name"); do
      ps -o pid,pcpu,time,command -p "$pid" | tail -1 >> $O/spin-$1.txt
      lim 40 sample "$pid" 2 -mayDie -file $O/sample-$1-$name-$pid.txt > /dev/null 2>&1
    done
  done
}
# settle <phase> <most seconds>: watches until three looks in a row are more than half idle.
settle() {
  local end=$((SECONDS + $2)) quiet=0
  while [ $SECONDS -lt $end ] && [ $quiet -lt 3 ]; do
    look "$1"; if [ "$IDLE" -gt 50 ]; then quiet=$((quiet + 1)); else quiet=0; fi; sleep 8
  done
  note "$1 settled=$quiet idle=$IDLE"
}
# app <phase> <udid> <most seconds>
app() {
  note "$1 app start"
  lim "$3" node apps/ios/scripts/play-video.ts "$2" $APP > $O/run-$1.txt 2>&1 &
  local pid=$! sampled=0 begun=$SECONDS
  while kill -0 $pid 2>/dev/null; do
    look "$1-app"
    cp apps/ios/build/play-video/page.txt $O/page-$1.txt 2>/dev/null
    if [ $sampled = 0 ] && [ $((SECONDS - begun)) -gt 100 ] && [ "$IDLE" -lt 15 ]; then spin "$1-app"; sampled=1; fi
    sleep 5
  done
  wait $pid; local code=$?
  cp apps/ios/build/play-video/page.txt $O/page-$1.txt 2>/dev/null
  for f in played broken; do mv apps/ios/build/play-video/$f.png $O/$1-$f.png 2>/dev/null; done
  note "$1 app exit $code"
  [ $code = 0 ]
}
ends() { note "$1 END"; touch $O/end-$1; }
halt() { sim 40 shutdown "$1"; pkill -9 -x launchd_sim; sleep 10; look "off"; }

xcrun simctl list runtimes > $O/runtimes.txt 2>&1; xcrun simctl list devices available >> $O/runtimes.txt 2>&1
sysctl -n hw.ncpu hw.memsize >> $O/runtimes.txt
look before
# A: a first boot, without the app.
sim 180 boot "$UDID"; sim 120 bootstatus "$UDID"; note "A booted"
settle A 240; spin A; ends A
# B: the app in the simulator that has settled, or has not.
app B "$UDID" 300 && WON=B; ends B
halt "$UDID"
# C: the same device again, warm.
sim 180 boot "$UDID"; sim 120 bootstatus "$UDID"; note "C booted"
settle C 120; spin C; app C "$UDID" 330 && WON=C; ends C
halt "$UDID"
if [ -n "$WON" ]; then note "won $WON"; ends D; exit 0; fi
# D: the newest runtime, with the push and map services stopped whenever they come back.
NEW=$(xcrun simctl list devices available -j | jq -r '[.devices | to_entries[] | select(.key | contains("iOS-27-2")) | .value[] | select(.name == "iPhone 17")][0].udid')
sim 180 boot "$NEW"; sim 120 bootstatus "$NEW"; note "D booted $NEW"
settle D 150; spin D
(while :; do pkill -9 -f 'RuntimeRoot.*(/apsd|/geod|Poster|Widget)'; sleep 2; done) & KILLER=$!
app D "$NEW" 330; kill $KILLER; ends D
halt "$NEW"
