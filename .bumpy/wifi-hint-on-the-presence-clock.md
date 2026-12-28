---
"@justus/web": patch
---

The WiFi hint and "Connecting to ..." are read from the presence clock instead of a machine with two timers of its own. Either can come up to 15 seconds later when the clock was running already. Both waits start again when the person comes back to the app or the device wakes.
