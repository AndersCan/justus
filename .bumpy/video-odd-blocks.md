---
"@justus/android": patch
"@justus/backend": patch
---

[user]: A broken video from another phone no longer keeps loading and using data after you close it.
A file from another phone with a block that is not full, other than its last one, is refused and its blocks are deleted. A read finds its place by the size of a full block and never goes past the end of the file.
