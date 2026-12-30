# Changelog

## 0.1.2

<sub>2026-12-30</sub>

- _(patch)_
  The computer app downloads the albums it keeps in full while no album is open: the host starts the backend with `network=unmetered`.
- _(patch)_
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

- _(patch)_
  [user]: Justus now says at once when it can't read your friends or computers, not only after the next change.
  [user]: Saving a deleted photo on your computer no longer skips it when another file has the same name and size.
  [user]: Start over on a computer leaves your own files alone, also when one has a name that Justus uses.
  Another user of a computer can no longer keep `justus status` from reaching a Justus whose folder cannot hold a socket.
- _(patch)_
  [user]: The Admin can turn off saving and sharing of others' photos for one person, on the card of somebody who asks to join and on that person's page. Off holds on every phone and computer of that person, and their own photos can still be shared.
  [user]: On a phone, screenshots and recordings are blocked while an album or its photos are open, for a person with it off. A computer doesn't block screenshots.
  The new `isSharingOff` flag on a member or viewer entry in `/members.json` and `/viewers.json` (see docs/adr/0012-sharing-per-person.md): the backend refuses the copy, the page leaves out the buttons, and the phone apps block screenshots with `share.block_screenshots`.

## 0.1.1

<sub>2026-12-25</sub>

- _(patch)_
  Two desktop windows opened at the same moment both start: the one that loses the fixed port starts its backend again on any free port.

## 0.1.0

<sub>2026-12-24</sub>

- _(minor)_
  [user]: You can add videos of up to 10 minutes to an album. Your device makes them smaller first, and the others download a video only when they play it. Everyone in the album needs this update to keep getting new photos and videos.
  Peer protocol 7: albums can hold videos. Deleted photos sent to the web layer say when they were a video.
- _(patch)_
  The Linux tarball has a README that names the packages for playing videos. The Linux app's own web view, and Firefox and WebKit on Linux, are tested with a video from the backend.
- _(patch)_
  A video that plays on after a jump is no longer loaded again every 20 seconds in the Linux app and WebKit, and shows no spinner over the picture. A jump that never lands goes on at the place it went to. A video that stops again soon after each load is tried less and less often.
- _(patch)_ The sheet that deletes an album keeps its count of photos and videos while the list loads again.
