---
"@justus/android": patch
"@justus/web": patch
"@justus/backend": patch
"@justus/core": patch
---

[user]: Photos you add while your computer is off now count as left to save, also after Justus restarts. Update Justus on the computer too, so that your phone can tell which albums it has.

A computer sends with each count which version of the phone's own drive it listed (`readTo` of `albumKept`), and the phone saves it with the count. The wait of a minute after the last count is gone.
