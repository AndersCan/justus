---
"@justus/backend": patch
"@justus/android": patch
---

[user]: A photo that is larger than Justus shows no longer fills up your phone when you open it.

A photo's size is read before any of it is fetched, a copy to the cache that fails ends the fetch, and a photo that waits for its phone no longer holds up the clearing of deleted photos.
