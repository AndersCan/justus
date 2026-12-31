---
"@justus/android": patch
"@justus/web": patch
---

[user]: A video that isn't on your phone now plays from your own computer when no phone that has it is connected. The computer must be on and have saved the video.

The player asked for a video only when a phone with it was connected. `isReachable` in `open-video.ts` also counts the person's own computers.
