---
"@justus/android": patch
"@justus/backend": patch
"@justus/core": patch
"@justus/web": patch
---

[user]: If an invite link comes from a newer Justus than yours, Justus tells you to update as soon as you ask to join.

Invite links carry the peer protocol of the phone that made them (`v`). An ask keeps it, and is marked `whoMustUpdate: "you"` while this phone's protocol is lower.
