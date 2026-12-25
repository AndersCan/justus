---
"@justus/android": patch
"@justus/backend": patch
"@justus/web": patch
---

[user]: Adding a phone by its code works again for people you already share an album with: they're invited to the album. For anyone else, Justus says to send the invite link.

`photos.enroll` lists nobody any more. It makes a Viewer of the album a Collaborator, sends the friend invite to a proven identity, and refuses any other code.
