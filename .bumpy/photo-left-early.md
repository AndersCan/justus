---
"@justus/android": patch
"@justus/backend": patch
---

[user]: Justus no longer closes by itself after a long scroll past photos that had not arrived yet.

A photo load that the page left while the photo was still being fetched kept its file open for good. With no file handles left (iPhones usually give an app 256), the next photo's read error reached a response without an error listener and ended the process.
