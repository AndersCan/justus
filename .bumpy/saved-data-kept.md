---
"@justus/android": patch
"@justus/backend": patch
"@justus/web": patch
"@justus/core": patch
---

[user]: Your albums, friends and blocked people stay when the phone runs out of battery or its storage gives an error while Justus saves. If what was saved is damaged, Justus uses its last good copy and tells you.

Saved JSON files reach the disk before they replace the old one, and each keeps its last good copy as `<name>.last`. A damaged file moves to `<name>.damaged-<time>`. Reading a whole file writes a missing or older copy, and a copy that cannot be replaced is deleted. When `justus.json` stays unreadable its copy is used; without one the store opens nothing and writes nothing.
