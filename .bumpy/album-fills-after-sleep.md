---
"@justus/android": patch
---

[user]: An album no longer shows "No photos in this album yet" after your phone slept while many photos were added: your photos stay in view and the new ones follow.
A drive whose photo list is not all on this phone keeps its last-read entries, fetches the rest of its file index and pushes once (new `Drive.fetchIndex` port call).
