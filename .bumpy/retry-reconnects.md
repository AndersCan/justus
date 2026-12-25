---
"@justus/android": patch
"@justus/backend": patch
"@justus/web": patch
---

[user]: Retry connects again when Justus could not load your photos, with no need to restart the app.

After a refused login the transport stopped for good and Retry only sent the request again. Retry and Refresh now start the connection first, and a page that started without one loads again once it is back. The backend logs why it refused a login.
