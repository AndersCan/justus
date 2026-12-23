---
"@justus/web": patch
"@justus/desktop": patch
---

A video that plays on after a jump is no longer loaded again every 20 seconds in the Linux app and WebKit, and shows no spinner over the picture. A jump that never lands goes on at the place it went to. A video that stops again soon after each load is tried less and less often.
