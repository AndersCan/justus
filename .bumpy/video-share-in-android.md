---
"@justus/android": minor
"@justus/web": minor
"@justus/backend": minor
"@justus/core": minor
---

[user]: You can share videos from your gallery to Justus, alone or together with photos, and choose the album they go into.
Shared videos wait in the shared-photos inbox (`SharedBatch.videos`), and `media.pickVideos` takes them out by batch id, so they join the same add flow as picked videos. A video over the limits is not copied and shows the usual message.
