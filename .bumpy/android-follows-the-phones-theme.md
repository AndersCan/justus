---
"@justus/android": patch
"@justus/web": patch
"@justus/core": patch
---

[user]: With Auto chosen, Justus now goes dark when your phone does.
[user]: With Light or Dark chosen, the app lock looks like that too. So does the start screen, from Android 12 on.

The app's theme is DayNight and the activity handles `uiMode` itself, so turning dark no longer starts the backend again. `share.status_bar` carries the choice in Settings instead of the page's look.
