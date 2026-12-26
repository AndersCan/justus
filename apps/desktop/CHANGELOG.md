# Changelog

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
