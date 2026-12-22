---
"@justus/backend": patch
"@justus/android": patch
---

[user]: After you remove someone from an album, it no longer keeps saying a photo is on your phone when it is not, even if your phone's storage was full at that moment.

- backend: a "this phone has it" mark that could not be deleted, or whose photo could not be looked up, is checked again after 2 seconds, then at doubling waits of up to 5 minutes.
