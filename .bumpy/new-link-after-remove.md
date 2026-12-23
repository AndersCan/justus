---
"@justus/backend": patch
"@justus/core": patch
"@justus/web": patch
---

After a Remove the app sends a new invite link instead of one from before it, which the removed person cannot ask through. The album's links carry an optional `beforeRemove` mark for this. An ask through a new link also arrives when the asker's clock is a little behind.
