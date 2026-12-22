---
"@justus/backend": patch
---

Moving an album, following it and handing it over copy files a piece at a time instead of holding each in memory. A handover fetch stops only when nothing new arrives for 30 seconds, and no longer holds up other changes to the album.
