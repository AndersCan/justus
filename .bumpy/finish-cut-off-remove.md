---
"@justus/android": patch
"@justus/backend": patch
---

[user]: If the app closed before it had finished removing someone from an album, it now finishes the next time you open it, so they cannot see photos added after that.

An album with `moveOwed` left by a cut-off Remove runs that Remove again at start, under the album's lock, once per start.
