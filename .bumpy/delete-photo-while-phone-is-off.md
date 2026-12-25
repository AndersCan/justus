---
"@justus/android": patch
"@justus/backend": patch
---

[user]: Deleting a photo someone else added no longer waits for ever when their phone is off.

The Admin's delete looks through a member's photo list for at most 3 seconds, and then takes the list as the screen last had it.
