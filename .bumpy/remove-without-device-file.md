---
"@justus/android": patch
"@justus/backend": patch
---

[user]: Removing someone from an album no longer hangs when their phone went off right after they joined.

A Remove read the removed person's `/device.json` without a time limit. When that file had not arrived before their phone went off, the Remove never ended: the album stayed on its old key and every later change to its people waited behind it. The read now ends after 5 seconds.
