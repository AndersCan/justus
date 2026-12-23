---
"@justus/android": patch
"@justus/backend": patch
---

[user]: Removing someone no longer hangs in an album that got a new Admin while the first Admin's phone is off.

A Remove copies the first Admin's photos to the album's new drives. When part of her photo list had not arrived before her phone went off, listing it waited without an end. The list now has the same 5-second limit for each next part as the photos, and then her own drive stays in the album as it does when a photo cannot be copied.
