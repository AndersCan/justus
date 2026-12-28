---
"@justus/android": patch
"@justus/backend": patch
"@justus/core": patch
---

[user]: A damaged or harmful picture from someone in an album can no longer make Justus run out of memory.

The size of every profile picture, grid picture, video poster and full copy from another person is read from the picture itself before it is shown, also of those kept by an earlier version. A PNG or WebP original above 64 megapixels, or a PNG above 32 with 16 bits for each colour, is kept and passed on, not opened. XMP with more than 100,000 attributes, end tags or comments is refused.
