---
"@justus/android": patch
"@justus/backend": patch
---

[user]: Justus no longer runs out of memory when it opens after long use.

At start the old log files are read one at a time, and only the newest 1000 lines stay in memory.
