---
"@justus/android": patch
"@justus/backend": patch
"@justus/web": patch
"@justus/core": patch
---

[user]: When a photo can't be prepared for sharing, Justus now tells you it was left out.
A `photos.add` always needs a prepared copy and its small copy; the in-band bytes path is gone. `PickManyResult` and the share inbox carry `skipped`.
