---
"@justus/android": patch
"@justus/backend": patch
---

A read without a time limit gives up only when no phone is connected, or none has sent anything for 30 seconds. It gave up after a second, also while the data was coming slowly: a photo the Admin removed could then show again for a moment.
