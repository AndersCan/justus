---
"@justus/android": patch
"@justus/web": patch
"@justus/backend": patch
"@justus/core": patch
---

[user]: Photos added to an album from now on keep the date they were taken when you save or share them.
The backend writes DateTimeOriginal into the shared copy when it stores it; the UTC offset stays out of the file.
