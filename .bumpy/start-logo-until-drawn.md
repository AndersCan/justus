---
"@justus/android": patch
"@justus/web": patch
---

[user]: When you open Justus, the logo stays until the page is there, instead of an empty screen.
[user]: While your albums load, you see grey tiles in the shape of the photos, not one grey block.

The host keeps the phone's start screen until the page's first `share.status_bar`, once that page can be drawn. App lock ends it at once.
