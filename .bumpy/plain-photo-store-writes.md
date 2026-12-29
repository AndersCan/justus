---
"@justus/backend": patch
---

Make Collaborator and leaving are plain writes under the album's lock instead of a state machine. An open album, its peer ports, the held marks and the retry timers are each made in one place.
