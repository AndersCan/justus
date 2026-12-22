---
"@justus/android": patch
"@justus/backend": patch
---

[user]: Removing someone from an album no longer loses photos when the phone is full or a photo could not be copied.

A move is announced and its old drives cleared only after the state that names the new drives is saved; when a save fails, the clearing waits for the next one that works. The state is written to a temporary file first, so a failed write keeps the old one. An earlier Admin's drive that could not be copied is no longer cleared against itself at the next start. A Remove right after a killed one deletes the drives the killed one filled.
