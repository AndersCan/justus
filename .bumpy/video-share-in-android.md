---
"@justus/android": minor
"@justus/web": minor
"@justus/backend": minor
"@justus/core": minor
---

[user]: You can share videos from your gallery to Justus, alone or together with photos, and choose the album they go into.
[user]: When you share more than 50 photos and videos to Justus at once, it now says that only the first 50 were taken.
Shared videos wait in the shared-photos inbox (`SharedBatch.videos`), and `media.pickVideos` takes them out by batch id, so they join the same add flow as picked videos. A shared video is copied by the same rule as a picked one: any size that fits in the free space; the length is checked afterwards, with the usual messages. A shared video goes back to the inbox when the app is closed before it was added.
