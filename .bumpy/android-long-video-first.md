---
"@justus/android": patch
"@justus/web": patch
"@justus/core": patch
---

[user]: A video that is too long to add now says so right away on Android, also when the phone is nearly full.
The page sends the longest length with `media.pickVideos`, and Android reads the length before it copies the file. An unknown length is copied and checked afterwards, as before.
