---
"@justus/android": patch
"@justus/backend": patch
---

[user]: An album no longer stops updating until you restart Justus when the connection dropped in the middle of a change.
A read without a time limit that had begun in the newest version waited for ever when a newer one came and the connection went before the rest of it. It now looks again for a version that is here. A Remove did this to the removed person's phone nearly every time.
