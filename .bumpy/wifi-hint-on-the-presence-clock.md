---
"@justus/web": patch
---

The WiFi hint and "Connecting to ..." are read from the presence clock instead of a machine with two timers of its own. Either can come up to 15 seconds later when the clock was running already.
