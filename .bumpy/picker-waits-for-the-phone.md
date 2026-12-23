---
"@justus/android": patch
"@justus/backend": patch
"@justus/core": patch
---

[user]: Taking more than 30 seconds to choose photos or take one no longer makes adding them fail.

The router waits 5 minutes for the phone's pickers and camera and 2 hours for shrinking a video, as the page already did, instead of its own 30 seconds.
