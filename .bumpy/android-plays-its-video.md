---
"@justus/android": patch
"@justus/backend": patch
"@justus/core": patch
---

[user]: Choosing photos or taking one no longer fails when it takes you longer than 30 seconds.
The backend waits for the phone's pickers and for shrinking a video as long as the page does. It gave up after 30 seconds, so a video that took longer to shrink was never added.
Picking videos may now take an hour instead of 5 minutes, since a phone may have to download them first, and a video interrupted while it shrinks is waited for overnight.
Tests on an emulator that a shared video plays in the app after it was shrunk, with sound, and that it can jump ahead.
