# 6. Removing a person blocks their key; the album does not move

Status: accepted (2026-12-23). Replaces point 3 of [ADR 0004](0004-album-keys.md).

## Context

A Remove used to move the album to new drives under a new key. Everybody who stayed
had to follow: copy their own photos, download others' again, keep two copies for a
while. Two Removes in a row, a phone that was off or a photo deleted meanwhile each
needed rules of their own, and a played video was lost on every phone that had played it.
All that cost fell on the people who stay.

## Decision

1. **A Remove writes, it does not move.** The Admin writes the person into
   `/removed-people.json` and takes them off `/members.json` or `/viewers.json`. Drives,
   key and invite link stay. The person's own drive leaves the album.
2. **The blocked key is the person's identity key**, one for one with their public key.
   Not an album drive's key and not a connection's key, which both change.
3. **Peers prove who they are.** Both sides of a connection sign its handshake hash, their
   role and both connection keys. A phone gives an album's drives only to a proven identity
   that it knows to belong to that album: by an "in" note, or by the signed device file on a
   drive the album lists, which it remembers across restarts. Not knowing means no, on the
   Admin's phone too. Without a proof: none of any album.
4. **A note signed by the Admin says who is in or out**: album, identity, state, counter and
   time. The highest counter wins; the time is only shown. "In" comes with the accept, so a
   phone that has not synced yet knows the new person. "Out" tells the removed phone, which is
   served no drive any more, and phones that have not synced. An album that moved at an
   earlier Remove had other keys: somebody who was off then only knows one of those, so the
   Admin also signs their "out" for each former key. The signed part names the key, so such a
   note counts in no other album. Members who knew that key pass it on.
   A leave is recorded the same way: before the person comes off the lists, the Admin writes
   them on the removed list, and the counter of their "out" follows. A phone that knew them
   only by an "in" note would otherwise go on giving them the album. An accept takes them off
   it. Nobody is told that a leaver was removed.
5. **One machine per person decides.** Each phone saves where every person of an album stands
   (`personInAlbum`), and only that state says whether they get its drives. An accept, a
   Remove, a note and a read of the lists are its events. An album saved by an earlier
   version gets the standings worked out once, at the first start.
6. **A core belongs to the drive that proves it.** Which files' core a drive has follows from
   the drive's own signers, and is worked out from the disk before the first peer is answered.
   A drive that several albums list needs a yes from each of them, also from two of one Admin:
   one of the lists is false. A phone's own drive is only in the album it was made for. Until
   the lists of every album were looked for after a start, a drive nobody is known to hold is
   given to nobody.
7. **Coming back is the Admin's choice.** An ask through a link from before the Remove is
   ignored. One through a later link reaches the Admin, and an accept takes them off the list.
   Their phone goes on with the drive it asked with. When that is another one than before, it
   copies its photos over first, so an app closed half-way starts the copy again. Times saved
   while the Admin's clock ran ahead are put back when the next link is made, in the same order,
   so that link counts as later.
8. **Albums that moved the old way stay readable** through `/earlier.json`. An album from
   before album keys still moves once, to get its key.

## Consequences

- A Remove costs the people who stay nothing: no copy, no download, no new link.
- The protection is that phones refuse, no longer a new key. Until a phone has heard of the
  Remove, the removed person can still get photos from it, also ones added after the Remove.
- The removed phone keeps the album key. Somebody in the album who hands them files, or a
  changed app of a person who stays, cannot be stopped by this. It could not before either:
  such a person could pass on the photos themselves.
- Refusing a drive works both ways: a phone also stops fetching that drive from the person
  it refuses. That is why "in" notes exist.
- Honest people can be refused after the update from v0.6.0. Two members whose phones never
  read each other's device file there (one was let in while the other was off, or they met for
  seconds) get nothing from each other until the Admin's updated phone has been on once.
- A removed person can list a drive of the album in an album of their own. A phone in both then
  refuses that drive to the people who are only in the first, except its own drives. Nobody
  gets a photo by it; leaving the false album ends it.
- Phones still on peer protocol 6 refuse nobody: two of them go on sharing with a removed
  person, also photos added after the Remove, until they update.
- Somebody removed on v0.6.0 while they were off hears of it once their own phone is updated
  too. So does somebody who stayed but whose phone never heard of the new key the album got then:
  no phone hands that key on any more. They keep their photos and come back through a new link. When the Admin's phone never learned who they are, nobody can sign a note for them.
- When nothing says who was removed, each accept of somebody without a known place in the album
  ends: it could be theirs. They get nothing from the Admin's phone until a list or a note names
  them, and an "in" note one of them has gets an "out". Those people ask again, and the Admin
  sees that ask although the lists still name them.
- A drive named in an ask is only the asker's word. It can keep an accept at the Remove of
  somebody known, and it never makes them the holder of a drive that another album lists.
- An entry on the removed list without an identity was written before the Admin knew who it
  was. Any signed note about the person counts as newer, and the entry goes once they turn out
  to be in the album with another drive.
- An invite link from before a Remove still lets its reader ask when it is copied by hand from
  its row; the Admin's answer decides.
- A member's phone passes the news of a deleted album on. It keeps the signed notes for that when
  the album listed somebody it never met: the two then learn from each other's "in" note.
- Part of peer protocol 7.
- In an album with a key from v0.6.0 a listed drive can have no known holder: its `/device.json`
  never reached the Admin's phone. While one is listed, the Admin signs no "out" for somebody who
  only might have held the drive of a person who left: it could put out somebody who stayed. The
  Admin's phone stops at once, but the other members would go on serving the person who left, until
  each listed drive has a name or the Admin removes one. Who left deletes the album from their phone
  and asks for nothing, so only a changed app gets photos this way, with the keys it kept. Nothing on
  the drives tells the Admin more, so a rule that stops it can only guess, and would put out people
  who stayed.
- In such an album a Remove does sign it, for everybody it could mean, as the removed person must
  stop getting photos at once. So it can put out somebody who stayed. They hear that they were
  removed, and come back through a new link. Albums made since v1.1.0 have neither.
