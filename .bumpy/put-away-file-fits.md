---
"@justus/android": patch
---

[user]: An ask you put away with Not now stays put away for the person who asked. Once the put-away list is full, Not now shows an error and the ask stays waiting.

The put-away read has a 2 s timeout, and a put-away write that would pass the 64 KB read cap is refused instead of dropping the oldest asks.
