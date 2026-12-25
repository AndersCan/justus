---
"@justus/backend": patch
---

A failed open of an own drive lets go of its index core, so a later open of the same drive does not wait forever.
