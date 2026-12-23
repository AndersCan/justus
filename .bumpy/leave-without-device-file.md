---
"@justus/android": patch
"@justus/backend": patch
---

[user]: When someone leaves an album and their phone goes off, you can still add and remove other people.

Taking a person who left off the lists read their `/device.json` without a time limit while it held the album's lock. It now gives up after 5 seconds, as a Remove does. The same limit holds for the next Admin's name in a handover.
