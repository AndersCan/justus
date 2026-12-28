---
"@justus/android": patch
"@justus/desktop": patch
---

[user]: Saving a deleted photo to Downloads again no longer replaces a copy you changed.
[user]: On a computer, Justus only saves in an empty folder or its own, and leaves your other folders alone.
[user]: On a Linux computer, saved photos go to the folder your desktop uses for downloads.
[user]: On a computer without a screen, `justus pair` and `justus status` work when Justus saves to a USB disk.

- The command socket moves to a private folder in /tmp when the storage folder cannot hold one; `status` tells a running Justus that does not answer from none.
- `justus --version`, a wrong option named while Justus is closed, and `help` without a home folder.
- `pair` names the folder to delete on a computer without a screen.
- A PNG with 16 bits for each colour counts twice in the pixel limit for converting.
- A damaged HEIC cannot keep an iPhone busy while its HDR numbers are read.
- `promote-android` and `submit-ios` refuse a test build.
