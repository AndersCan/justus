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
   served no drive any more, and phones that have not synced.
5. **Coming back is the Admin's choice.** An ask through a link from before the Remove is
   ignored. One through a later link reaches the Admin, and an accept takes them off the list.
6. **Albums that moved the old way stay readable** through `/earlier.json`. An album from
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
- One honest person can be refused: a member whose phone never read the new Admin's device file
  before an earlier version of Justus handed the album over, when the earlier Admin never comes
  back. They keep the album as it was. It ends when the earlier Admin's phone is on once, or
  with an invite link from the new Admin.
- Part of peer protocol 7.
