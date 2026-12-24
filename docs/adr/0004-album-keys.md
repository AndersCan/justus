# 4. Each album has a keyring drive that seals its key to each member

Status: accepted (2026-12-12). Context: #1275.

## Context

An album's drives are readable by anyone who has their key. Until now a new
album's drives are plain, and an asker's drive takes its first write before any
key exists. Members who are offline when the Admin accepts them must still get
the album key, and removing someone must stop them reading later photos.

## Decision

1. **A keyring drive per album.** The Admin owns an unencrypted drive holding
   `/keys/<identity>`: the X-Wing seal of every current and earlier album key for
   that member. The seal's associated data is `"justus-albumkey/v1"`, the keyring
   drive key and the recipient identity. `accepted` carries only the keyring's
   drive key, and `/folder.json` names the keyring too.
2. **Key ids.** A key's id is the first 8 bytes of BLAKE2b with the context
   `"justus-albumkey-id/v1"` over the key. `/earlier.json` entries and
   `/folder.json` carry a `keyId`; no `keyId` means an old plain drive.
3. **Removing someone rotates the key.** (Replaced by [ADR 0006](0006-remove-by-list.md).) The Admin writes a new key into every
   remaining entry and deletes the removed person's entry. Photos from then on
   use the new key; earlier entries keep their old key id.
4. **Handover makes a new keyring.** The new Admin writes its own keyring and
   points to it from its `/folder.json`; existing members follow it from there.
5. **Older askers.** `PEER_PROTOCOL` is raised to 6 for the new drive fields.
   The Admin never seals to a phone that does not speak protocol 6; such a phone
   sees the existing "Update Justus to join" state.
6. **Nothing is written before the key.** An asker writes nothing to its album
   drive until its key has arrived; the drive's key is derived from the namespace
   alone.

## Consequences

Each album has one more drive, so handover and moving an album must keep the
keyring reachable. Member phones read their key from any peer holding the
keyring, not only from the Admin. The pure album-key machine
(`apps/backend/src/albums/album-key-machine.ts`) tracks key ids and sealed
entries; it writes nothing, so the drive code stays behind its own tests.
