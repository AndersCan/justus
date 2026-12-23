---
"@justus/android": patch
"@justus/backend": patch
"@justus/core": patch
---

[user]: Taking more than 30 seconds to choose photos or take one no longer makes adding them fail.

The router and the Android and iOS apps wait 5 minutes for the pickers and the camera, as the page already did, instead of their own 30 seconds. The router waits 2 hours for shrinking a video.
