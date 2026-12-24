---
"@justus/android": minor
"@justus/web": minor
"@justus/core": minor
"@justus/backend": patch
---

[user]: One button now picks photos and videos together, and one list shows how far they are.

`media.pickMedia` replaces `media.pickMany` and the picker of `media.pickVideos`. Videos shared from another app are taken out of the inbox with `media.takeSharedVideos`. One pick holds 50 photos and videos together; the limit of 10 videos is gone.
