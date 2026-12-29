# 3. An Admin hands an album on with a drive pointer and signed link proofs

Status: ended. No phone starts a handover since v1.1.0 (2026-12-23), and none is followed since
v2.0.0. Context: #824.

An album stays with the Admin who made it. To hand things on, someone makes a new album with the
same people. An album that was handed over can only be looked at: every phone keeps the photos it
has, in an album it shows as from an old version, and sends and takes nothing in it
(`apps/backend/src/albums/old-album.ts`). Its earlier Admin still has a key that opens it, and v1
gave it a new key once for that; to go on with such albums would keep that move, and all of the
below, for a few test albums.

## Context

The Admin's drive holds the six list files (`/members.json`, `/viewers.json`,
`/folder.json`, `/removed.json`, `/earlier.json`, `/former.json`) every phone
reads. When the Admin leaves, the album must go on under a Collaborator, also
on phones that are off, and people who asked with the old links must reach the
new Admin.

## Decision

1. **A pointer on the old drive.** The leaving Admin writes `/admin.json`
   (`version`, `next.key`, `next.identity`, `next.name`, `at`) as that drive's
   last write. The next Admin's own drive first takes the six lists
   (`takeAdminRecords`), `/members.json` last, so a readable member list means
   a whole copy.
2. **Every phone follows the pointer** (`followAdmin`), so a phone that was off
   catches up from the drives alone. A hop is taken only when the next key is a
   Collaborator in the current lists, its `/device.json` verifies to the named
   identity, its `/members.json` reads, and it is not a cycle. The chain stops
   at 16; a failed hop is retried on the next change.
3. **Links keep working through signed proofs.** For each invite code the
   leaving Admin signs `justus-handover/v1:<code>:<next identity>` with their
   identity. An asker given the proof chain (`handedOver` answer) checks
   `chainReaches` from the Admin they asked to the Admin who answers. A chain
   of such links covers later handovers.
4. **Peer messages** (`handover`, `handoverReady`, `handoverDone`) carry the package of links, retired codes and answers.
   `handoverReady` carries `listsDigest` of the lists as the next Admin copied
   them; the leaving Admin finishes only when it matches the digest of the lists
   it sent, less the next Admin (`listsDigest` with `without`).
5. **Version 1 only.** Another version is not followed.

## Consequences

No server and no key moves: trust comes from the old lists and the new drive's
identity proof. Whether the leaving Admin's photos stay is left open.
