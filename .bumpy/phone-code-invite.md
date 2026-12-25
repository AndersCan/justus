---
"@justus/android": patch
"@justus/backend": patch
"@justus/web": patch
---

[user]: Adding someone by their phone's code works again for people you already share an album with: they get an invite. For anyone else, Justus now says to send the invite link.

`photos.enroll` lists nobody any more. It makes a Viewer of the album a Collaborator, sends the friend invite to a proven identity, and refuses any other code.
