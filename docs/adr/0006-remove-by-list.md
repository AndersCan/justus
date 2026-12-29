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
   served no drive any more, and phones that have not synced. The signed part names the album's key, so a note
   counts in no other album.
   A leave is recorded the same way: before the person comes off the lists, the Admin writes
   them on the removed list, and the counter of their "out" follows. A phone that knew them
   only by an "in" note would otherwise go on giving them the album. An accept takes them off
   it. Nobody is told that a leaver was removed.
5. **One machine per person decides.** Each phone saves where every person of an album stands
   (`personInAlbum`), and only that state says whether they get its drives. An accept, a
   Remove, a note and a read of the lists are its events. An album from before
   v1.1.0 has none saved, and gets them from the lists.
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
8. **Albums that moved the old way stay readable** through `/earlier.json`. No album
   moves any more: one that never got a key can only be looked at.
9. **On the Admin's phone every listed drive has a known holder.** An accept saves whose drive it is, and one
   that cannot, as the ask names a drive of another album, fails and lists nobody. So a leave always signs its
   "out", and a Remove signs only for the person it names. An album from v0.6.0 saved no holders. There the
   Admin's phone looks once whose each listed drive is, by the signed file on it. When it knows all of a drive
   and there is no such file, or one that proves nobody, or the drive is from before the album had its key,
   nothing says whose the drive is. Those drives go off the lists, all in one go, and whoever has no place
   left then is signed out. With a read that fails or takes too long, while any part of that file did not come
   yet, or without the newest lists, nobody goes. The phone looks again after 5 seconds, then after twice as
   long each time up to 30 minutes, at each start, and whenever it learns who somebody is. That can take
   weeks, until the last of them came online. Until then the album goes on as it is: everybody on the lists
   gets everything. A new album is saved as looked at. Those who went come back through a new link. The drives
   stay on `/earlier.json`, so no photo leaves the album.
10. **Who left or was removed without a name is found by counting.** Before the look is done, a leave or a Remove
    can take off a drive that nothing names, and then nothing says who went. As long as there is a listed drive
    without a known holder for each person in the album without a known drive, everybody is in. Once there are
    more such people than such drives, one of them is out, and none of them gets anything from the Admin's phone
    but the drives without a holder, and the album key sealed to them. With those a phone that did not go names
    itself, which ends it for that person. The same is true of those whose yes ended with such a Remove, as
    v1.4.0 did it. Until then the one who went can still get what this phone has of a drive without a holder.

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
- Somebody who was off while v0.6.0 gave the album a new key, as somebody was removed, and who did not hear of it
  from v1.1.0 to v1.4.0 either, is not told any more. Their copy looks like an album where nobody adds photos. They
  keep what they have and get in with a new link, which puts the album in its place.
- Somebody in an album from v0.6.0 whose drive has no file that proves who they are goes off the lists when the Admin's
  phone looks. The Admin sees their ask again, and a yes lets them in.
- In an album from v0.6.0 with two people the Admin's phone cannot name, the one who stays gets nothing new from that
  phone after the other one left, until their own phone comes online together with it.
- A drive named in an ask is only the asker's word. It never makes them the holder of a drive that another album
  lists.
- An entry on the removed list without an identity was written before the Admin knew who it
  was. Any signed note about the person counts as newer, and the entry goes once they turn out
  to be in the album with another drive.
- An invite link from before a Remove still lets its reader ask when it is copied by hand from
  its row; the Admin's answer decides.
- A member's phone passes the news of a deleted album on. It keeps the signed notes for that when
  the album listed somebody it never met: the two then learn from each other's "in" note.
- Part of peer protocol 7.
