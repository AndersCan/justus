#!/bin/bash
# One-off: does the app stay up in a simulator, plain (A), with the check library (B) or with the
# check compiled in (C), and does a video play in it? 18 and 26 are the iOS versions.
#   run      all tries; each result goes to facts.txt at once
#   follow   prints new facts, 9 minutes at most
#   stop     ends the tries and the simulators, whatever hangs
#   result   the verdicts; fails unless a video played
cd "$(dirname "$0")/.." || exit 1
IOS=$PWD/apps/ios; O=$IOS/build/trace; FACTS=$O/facts.txt
PLAIN=$IOS/build/plain/Justus.app; INSIDE=$IOS/build/inside/Justus.app
LIBRARY=$IOS/build/play-video/PlayCheck.dylib; PAGE=$IOS/build/play-video/page.txt
DEVICES=$HOME/Library/Developer/CoreSimulator/Devices
RUNNING='Justus\.app/Justus( |$)'
HUNG=142 # What `lim` exits with when the time is over.
SEEN=0; UP=no; PLAYED=no

lim() { perl -e 'alarm shift; exec @ARGV or exit 127' "$@"; }
fact() { echo "$(date -u +%T) $*" | cut -c1-900 >> "$FACTS"; }
facts() { sed 's/^/    /' | cut -c1-500 >> "$FACTS"; }
verdict() { local name=$1; shift; fact "VERDICT $name: $*"; }
count() { wc -l < "$1" | tr -d ' '; }
# Prints the lines of a file that came after the first $SEEN.
news() {
  local now; now=$(count "$1")
  [ "$now" -gt "$SEEN" ] && sed -n "$((SEEN + 1)),${now}p" "$1"
  SEEN=$now
}
look() {
  lim 40 top -l 2 -s 3 -n 12 -o cpu -stats pid,cpu,time,command > "$O/top.now"
  IDLE=$(awk '/^CPU usage/{v=$7} END{print int(v)}' "$O/top.now")
  { echo "LOOK $(date -u +%T) $1 idle $IDLE"; awk '/^PID/{n++; next} n==2' "$O/top.now" | head -8; } >> "$O/cpu.txt"
}
busy() { look "$1"; fact "$1 Mac: idle $IDLE %, load $(sysctl -n vm.loadavg)"; }
screenshot() {
  lim 30 xcrun simctl io "$2" screenshot "$O/$1.png" > /dev/null 2>&1 || fact "$1.png: no screenshot"
}
halt() {
  lim 30 xcrun simctl shutdown all > /dev/null 2>&1
  pkill -9 -x launchd_sim; pkill -9 -f RuntimeRoot
  fact "simulators stopped: $1"
}

stop() {
  if [ ! -f "$O/end" ] && [ -f "$O/pid" ]; then
    kill -9 "$(cat "$O/pid")"; pkill -9 -f 'play-video\.ts'
    fact "CUT OFF ($1): what has no verdict above was not checked"
  fi
  halt "$1"; touch "$O/end"
}

follow() {
  [ -f "$FACTS" ] || { echo "Nothing was started, so nothing was checked."; return; }
  SEEN=$(cat "$O/seen" 2> /dev/null || echo 0)
  for _ in $(seq 108); do
    news "$FACTS"; echo "$SEEN" > "$O/seen"
    [ -f "$O/end" ] && break
    sleep 5
  done
  news "$FACTS"; echo "$SEEN" > "$O/seen"
}

result() {
  local name
  for name in A18 B18 C18 A26 B26 C26; do
    grep "VERDICT $name:" "$FACTS" 2> /dev/null || echo "$name: NO VERDICT (not needed, not reached or cut off)"
  done
  grep -q 'VERDICT [BC][0-9]*: PLAYED' "$FACTS" && return 0
  echo "No video played in this run."; return 1
}

static() {
  local file
  for file in "$LIBRARY" "$PLAIN/Justus" "$PLAIN/Justus.debug.dylib" \
    "$PLAIN/Frameworks/BareKit.framework/BareKit" "$INSIDE/Justus.debug.dylib"; do
    if [ ! -f "$file" ]; then fact "static: no file ${file#"$IOS"/}"; continue; fi
    { lim 30 vtool -show-build "$file"; lim 30 otool -L "$file"; lim 30 codesign -dv "$file"; } > "$O/static.now" 2>&1
    { echo "== $file"; cat "$O/static.now"; } >> "$O/static.txt"
    fact "static ${file#"$IOS"/}: $(awk '$1 ~ /^(platform|minos|sdk|Signature)/{printf "%s ", $0}' "$O/static.now")"
    grep 'compatibility version' "$O/static.now" | grep -v '/System/\|/usr/lib/' | facts
  done
}

# shellcheck disable=SC2016 # The dollar signs are jq's.
REPORT='.usedImages as $images | (.faultingThread // 0) as $n
  | "exception: \(.exception // "none in the report" | tojson)",
    "termination: \(.termination // "none in the report" | tojson)", "said: \(.asi // {} | tojson)",
    "first frames of thread \($n):",
    ((.threads // [])[$n].frames // [] | .[:10][]
      | "  \($images[.imageIndex].name // "?") \(.symbol // "no symbol") +\(.symbolLocation // .imageOffset)")'

# Crash reports newer than the launch. ReportCrash can be slow, so it waits for one of the app.
reports() { # <name> <simulator>
  local name=$1 dir file found="" text end=$((SECONDS + 90))
  local dirs=("$HOME/Library/Logs/DiagnosticReports" "/Library/Logs/DiagnosticReports"
    "$DEVICES/$2/data/Library/Logs/DiagnosticReports" "$DEVICES/$2/data/Library/Logs/CrashReporter")
  while [ $SECONDS -lt $end ]; do
    found=$(find "${dirs[@]}" -type f -name 'Justus*' -newer "$O/$name.mark" 2> /dev/null)
    [ -n "$found" ] && break
    sleep 3
  done
  sleep 2; mkdir -p "$O/reports"
  for dir in "${dirs[@]}"; do
    if [ ! -d "$dir" ]; then fact "$name reports: no folder $dir"; continue; fi
    if [ ! -r "$dir" ]; then fact "$name reports: CANNOT READ $dir"; continue; fi
    find "$dir" -type f -newer "$O/$name.mark" > "$O/new.now" 2> /dev/null
    fact "$name reports: $(find "$dir" -type f 2> /dev/null | wc -l | tr -d ' ') files, $(count "$O/new.now") new in $dir"
    head -10 "$O/new.now" | facts
    while read -r file; do cp "$file" "$O/reports/$name-${file##*/}"; done < "$O/new.now"
  done
  [ -n "$found" ] || { fact "$name reports: looked for 90 s, none of the app in the folders above"; return; }
  echo "$found" | while read -r file; do
    fact "$name report ${file##*/}"
    text=$(tail -n +2 "$file" | jq -r "$REPORT" 2>&1) && [ -n "$text" ] || text="CANNOT PARSE: $text
$(head -c 1500 "$file")"
    echo "$text" | facts
  done
}

logs() { # <name> <simulator>
  local name=$1 log
  lim 90 xcrun simctl spawn "$2" log show --last 6m --info --style compact --predicate \
    'process == "Justus" OR eventMessage CONTAINS[c] "justus"' > "$O/$name.simulator.log" 2>&1
  fact "$name simulator log: exit $?, $(count "$O/$name.simulator.log") lines"
  lim 90 log show --last 6m --info --style compact --predicate \
    'process == "amfid" OR process == "ReportCrash" OR (process == "kernel" AND eventMessage CONTAINS "Justus")' > "$O/$name.mac.log" 2>&1
  fact "$name Mac log: exit $?, $(count "$O/$name.mac.log") lines"
  for log in simulator mac; do
    grep -iE 'watchdog|8badf00d|terminat|exited|dyld|crash|denied|not valid' "$O/$name.$log.log" | tail -10 | facts
  done
}

why() { # <name> <simulator>
  local file
  for file in "$O/$1.err" "$DEVICES/$2/data$O/$1.err"; do
    if [ ! -f "$file" ]; then fact "$1 stderr: no file $file"; continue; fi
    fact "$1 stderr: $(count "$file") lines in $file"; tail -15 "$file" | facts
  done
  fact "$1 launchd: $(lim 30 xcrun simctl spawn "$2" launchctl list 2>&1 | grep -i justus || echo 'no line of the app')"
  reports "$1" "$2"; logs "$1" "$2"
}

# Sets UP to yes when the process is there 60 s after it was first seen and the launch came back.
start() { # <name> <simulator> <app> [VARIABLE=value...]
  local name=$1 udid=$2 app=$3 id code="" pid="" now first="" last="" back="" began shot=10
  shift 3; UP=no
  if [ ! -d "$app" ]; then verdict "$name" "NOT CHECKED, no build at $app"; return; fi
  id=$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")
  busy "$name"
  lim 60 xcrun simctl uninstall "$udid" "$id" > /dev/null 2>&1; pkill -9 -f "$RUNNING"
  lim 180 xcrun simctl install "$udid" "$app" > "$O/$name.install" 2>&1; code=$?
  if [ $code != 0 ]; then
    verdict "$name" "NOT CHECKED, install failed (exit $code)"; facts < "$O/$name.install"; return
  fi
  screenshot "$name-before" "$udid"
  touch "$O/$name.mark"; sleep 1; began=$SECONDS; code=""
  (
    [ $# = 0 ] || export "$@"
    lim 180 xcrun simctl launch "--stdout=$O/$name.out" "--stderr=$O/$name.err" "$udid" "$id"; code=$?
    if [ $code != 0 ] && [ $code != $HUNG ]; then
      echo "exit $code, again without output files"
      lim 180 xcrun simctl launch "$udid" "$id"; code=$?
    fi
    echo $code > "$O/$name.code"
  ) > "$O/$name.launch" 2>&1 &
  while sleep 2; do
    now=$((SECONDS - began)); pid=$(pgrep -f "$RUNNING" | head -1)
    if [ -z "$back" ] && [ -s "$O/$name.code" ]; then
      back=$now; code=$(cat "$O/$name.code")
      fact "$name launch came back after $now s, exit $code: $(tr '\n' ' ' < "$O/$name.launch")"
    fi
    if [ -n "$pid" ]; then
      [ -n "$first" ] || { first=$now; fact "$name process $pid first seen after $now s"; }
      last=$now
    elif [ -n "$first" ] && [ -n "$back" ]; then break; fi
    if [ $now -ge $shot ]; then screenshot "$name-$now" "$udid"; shot=$((shot * 2 + 10)); fi
    [ -n "$back" ] || continue
    [ "$code" = $HUNG ] && break
    if [ -n "$pid" ] && [ $now -ge $((first + 60)) ]; then UP=yes; break; fi
    [ -z "$first" ] && [ $now -ge $((back + 20)) ] && break
  done
  screenshot "$name-last" "$udid"; busy "$name after $now s"
  if [ $UP = yes ]; then
    verdict "$name" "UP, process $pid there for 60 s (whether on screen: $name-last.png)"; return
  fi
  if [ "$code" = $HUNG ]; then
    verdict "$name" "NOT UP, launch HUNG for 180 s, process ${pid:-not there}, first seen ${first:-never}"
  elif [ -n "$first" ]; then
    verdict "$name" "NOT UP, process seen from $first s to $last s, gone at $now s"
  else
    verdict "$name" "NOT UP, launch exit $code, process never seen"
  fi
  why "$name" "$udid"
}

# The check runs in the app from its launch on; this waits for it and judges.
play() { # <name> <simulator>
  local name=$1 node code gone=0; SEEN=0
  lim 420 node apps/ios/scripts/play-video.ts --launched "$2" > "$O/$name.run" 2>&1 & node=$!
  while kill -0 $node 2> /dev/null; do
    news "$PAGE" > "$O/news.now"; facts < "$O/news.now"
    if pgrep -f "$RUNNING" > /dev/null; then gone=0; else gone=$((gone + 1)); fi
    if [ $gone = 3 ]; then fact "$name process gone during the check"; kill -9 $node; fi
    sleep 3
  done
  wait $node; code=$?
  news "$PAGE" > "$O/news.now"; facts < "$O/news.now"; cp "$PAGE" "$O/$name.page.txt"
  cp "$IOS"/build/play-video/*.png "$O/" 2> /dev/null
  busy "$name after the check"
  if [ $code = 0 ]; then PLAYED=yes; verdict "$name" "PLAYED"; return; fi
  if [ -s "$PAGE" ]; then verdict "$name" "UP, CHECK FAILED (exit $code): $(grep '^FAIL' "$O/$name.run" | tr '\n' ' ')"
  else verdict "$name" "UP, CHECK NEVER STARTED (exit $code), the app said nothing"; fi
  why "$name" "$2"
}

tries() { # <iOS> <simulator>; fails when the plain app is not up
  local ios=$1 udid=$2 code env quiet=0 end
  env=("SIMCTL_CHILD_PLAY_CHECK_LOG=$PAGE" "SIMCTL_CHILD_PLAY_CHECK_SCRIPT=$PWD/e2e/video-in-app/play-video.js")
  if [ -z "$udid" ]; then verdict "A$ios" "NOT CHECKED, no iOS $ios simulator here"; return 1; fi
  lim 180 xcrun simctl boot "$udid" > "$O/boot$ios.txt" 2>&1
  lim 300 xcrun simctl bootstatus "$udid" >> "$O/boot$ios.txt" 2>&1; code=$?
  if [ $code != 0 ]; then
    verdict "A$ios" "NOT CHECKED, the simulator did not boot (exit $code)"; tail -5 "$O/boot$ios.txt" | facts; return 1
  fi
  end=$((SECONDS + 120))
  while [ $SECONDS -lt $end ] && [ $quiet -lt 3 ]; do
    look settle; if [ "$IDLE" -gt 50 ]; then quiet=$((quiet + 1)); else quiet=0; fi; sleep 5
  done
  fact "iOS $ios booted, quiet looks: $quiet of 3"

  start "A$ios" "$udid" "$PLAIN"
  [ $UP = yes ] || return 1
  : > "$PAGE"
  if [ -f "$LIBRARY" ]; then
    start "B$ios" "$udid" "$PLAIN" "${env[@]}" "SIMCTL_CHILD_DYLD_INSERT_LIBRARIES=$LIBRARY"
    [ $UP = yes ] && play "B$ios" "$udid"
    [ $PLAYED = yes ] && return 0
  else verdict "B$ios" "NOT CHECKED, the library was not built"; fi
  : > "$PAGE"
  start "C$ios" "$udid" "$INSIDE" "${env[@]}"
  [ $UP = yes ] && play "C$ios" "$udid"
  return 0
}

run() {
  mkdir -p "$O" "$(dirname "$PAGE")"; echo $$ > "$O/pid"
  # The hard stop does not depend on what the tries wait for.
  ( sleep 2000; exec .github/play-trace.sh stop "hard stop after 33 min" ) & local guard=$!
  fact "$(xcodebuild -version | tr '\n' ' '), $(sysctl -n hw.ncpu) cores, iOS 18: ${UDID_18:-none}, iOS 26: ${UDID_26:-none}"
  # Builds leave these behind, and they starve a small Mac.
  local daemon; for daemon in XCBBuildService SWBBuildService swift-build; do pkill -x $daemon; done
  static
  tries 18 "$UDID_18" || { halt "iOS 18 done"; tries 26 "$UDID_26"; }
  kill $guard; halt "all tries done"; touch "$O/end"
}

case $1 in
  run | follow | result) "$1" ;;
  stop) stop "${2:-asked}" ;;
  *) echo "Usage: play-trace.sh run|follow|stop|result"; exit 2 ;;
esac
