---
"@justus/android": patch
"@justus/backend": patch
---

[user]: Someone you remove from an album no longer gets back in through an invite that was still being sent to them.
[user]: Adding a removed person by their phone's code now tells you to send them an invite link. It said "Invited" before, and nothing showed on their phone.

A Remove ends the friend invite that waits for that person's phone, and `photos.enroll` refuses the code of somebody removed from the album.
