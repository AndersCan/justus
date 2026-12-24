---
"@justus/android": patch
"@justus/backend": patch
"@justus/core": patch
---

Picking videos may take an hour instead of 5 minutes, since a phone may have to download them first. A video that is interrupted while it shrinks is waited for a day instead of 2 hours (3 on Android), since the phone answers when the app is opened again.
Tests on an emulator that a shared video plays in the app after it was shrunk, with sound, and that it can jump ahead.
