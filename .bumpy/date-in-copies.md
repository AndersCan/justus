---
"@justus/android": patch
"@justus/web": patch
"@justus/backend": patch
"@justus/core": patch
---

[user]: Photos you save or share from an album keep the date they were taken.
Backend writes DateTimeOriginal (and OffsetTimeOriginal when known) into the shared display copy via withTakenAt; readTakenAt reads it back.
