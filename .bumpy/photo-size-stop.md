---
"@justus/backend": patch
"@justus/android": patch
---

[user]: A photo that is larger than Justus shows no longer fills up your phone when you open it.

A photo's size is read before any of it is fetched, and a copy to the cache that fails, or that nobody waits for any more, ends the fetch.
