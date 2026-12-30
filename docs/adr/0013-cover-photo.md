# 13. The Admin marks an album's Cover photo, in the album's own file

Status: accepted (2026-12-30).

## Context

An album's card showed the photo added last, and nobody could choose another one. A card was empty when that photo had no small
picture, though the album had others.

## Decision

1. **One Cover photo per album, marked by the Admin, seen by everybody in it.** There is none per phone.
2. **It is `cover: "<drive key>:<photo id>"` in `/folder.json`**, next to the album's name, on the Admin's drive, which only the Admin's
   phone writes. That is how `/removed.json` names a photo. No field means that none is marked. The phone that writes it keeps every other
   field, and writes nothing when it cannot read the file: the file holds the album's keys too.
3. **Every phone checks it and saves what the file said when it was last read** in its own album record, the Admin's phone too. A file that cannot be read changes nothing. A field that is no text, too long or not
   in this form counts as none. One that names a photo the album does not list, as it was deleted or is by somebody who was removed or blocked,
   does nothing.
4. **The card shows the Cover photo when its small picture is on this phone, else the photo added last whose small picture is.** The backend
   picks it for each list and says so with `isOnCard`, as only it knows whose bytes are here. It looks for those of at most 20 photos of others, for at most 2 seconds. When nothing is here the page asks for the
   small picture of the newest photo and waits. The whole file of somebody else is asked for only when it has no small picture, and is sent only while it is small enough, as in the grid.

## Consequences

- An app from before this ignores the field and keeps showing the newest photo.
- The mark goes by the drive. A person who comes back after a Remove can have another drive: a mark on a photo of theirs then ends, and the Admin can mark it again. It is not found by its id alone, as anybody who may add photos can reuse an id.
- After the Admin loses their phone nobody leads the album ([ADR 0011](0011-a-lost-phone.md), rule 10): the Cover photo stays as it was.
- Everybody in the album can read the field, as they can the name.
- No new peer protocol.
