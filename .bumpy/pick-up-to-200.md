---
"@justus/android": minor
"@justus/backend": patch
"@justus/core": patch
"@justus/web": patch
---

[user]: Pick or share up to 200 photos and videos at once, instead of 50. Your phone's own photo picker may allow fewer.

`MAX_PICK` is 200. On Android the picker opens with the phone's own limit when that is lower, since `PickMultipleVisualMedia` throws above it.
