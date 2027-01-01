---
"@justus/android": patch
"@justus/web": patch
"@justus/backend": patch
"@justus/core": patch
---

[user]: Photos you save or share from an album keep the date they were taken.
The backend writes DateTimeOriginal into the shared copy when it stores it; the UTC offset stays out of the file.
