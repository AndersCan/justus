---
"@justus/android": patch
"@justus/web": patch
---

[user]: An album you name right after opening Justus is now made. If one can't be made, Justus says so and keeps the name.
`startAlbum` waits for the list of albums still being read, up to 10 s.
After a failed create the list is read again, so an album the phone made late is taken instead of made twice. Cancel forgets the kept name.
