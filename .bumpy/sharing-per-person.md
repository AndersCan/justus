---
"@justus/core": patch
"@justus/backend": patch
"@justus/web": patch
"@justus/desktop": patch
"@justus/android": minor
---

[user]: The Admin can turn off saving and sharing of others' photos for one person, on the card of somebody who asks to join and on that person's page. Off holds on every phone and computer of that person, and their own photos can still be shared.
[user]: On a phone, screenshots and recordings are blocked while an album or its photos are open, for a person with it off. A computer doesn't block screenshots.
The new `isSharingOff` flag on a member or viewer entry in `/members.json` and `/viewers.json` (see docs/adr/0012-sharing-per-person.md): the backend refuses the copy, the page leaves out the buttons, and the phone apps block screenshots with `share.block_screenshots`.
