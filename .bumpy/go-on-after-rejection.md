---
"@justus/android": patch
"@justus/backend": patch
---

[user]: Justus no longer closes by itself when a connection to another phone ends at the wrong moment.

Bare reports a rejection as uncaught although it has a handler when a connection closes in the same turn (#1629). A rejection is now logged and the app goes on; an uncaught exception still ends it.
