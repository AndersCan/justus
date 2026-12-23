---
"@justus/android": patch
"@justus/backend": patch
"@justus/core": patch
---

[user]: Playing someone's video no longer fills up a phone that is nearly out of space.
A video from another phone is not fetched above the size limit for adding one, or when it would leave less than the spare space free. The check on the push about deleted photos covers `video` and `preview`.
