---
"@justus/android": none
---

The iPhone app looks at the page's session cookie every few seconds. Waiting for WebKit to report a lost cookie did not work on iOS 26, so the page there still stayed locked out until a restart.
