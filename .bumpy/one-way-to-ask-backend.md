---
"@justus/web": patch
---

Every machine asks the backend through `askBackend`, which types the result and hands a failure on with its message and code. `runInvoke` is gone.
The download speed machine has one state for a shown speed.
The preferences machine has one event for a changed choice.
The invite link machine has one event for a new link and one state for links being turned off, one or all.
