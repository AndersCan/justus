---
"@justus/backend": patch
---

Every drive has `heldByPeer`, `clearEveryVersion` and `deletedSince`: callers no longer ask whether they are there. Joining and leaving meeting topics, and keeping what a full disk refused, are each written once (`served-topics.ts`, `keep-when-full.ts`).
