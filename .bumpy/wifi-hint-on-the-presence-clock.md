---
"@justus/web": patch
"@justus/android": patch
---

[user]: When you come back to Justus, an album says it is connecting again before it says nobody is connected or suggests WiFi, unless it already suggested WiFi. Both can come up to 15 seconds later than before.

The WiFi hint and "Connecting to ..." are read from the presence clock instead of a machine with two timers of its own. Either can come up to 15 seconds later when the clock was running already. Both waits start again when the person comes back to the app or the device wakes. A hint that already shows stays until somebody is reached.
