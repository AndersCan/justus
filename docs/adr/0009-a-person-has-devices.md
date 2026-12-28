# 9. A person has devices: one signed list says which computers are theirs

Status: accepted (2026-12-28). Context: #1893. Builds on [ADR 0006](0006-remove-by-list.md)
and [ADR 0007](0007-helper.md).

## Context

Every device is its own member. So a person's own computer joins each album like a stranger, the
Admin accepts it each time, a Remove can leave it behind, and nothing connects it to the phone it
belongs to. When that phone is lost, its albums are lost with it, although the computer has every
photo.

## Decision

1. **The person is the identity of their phone.** Album lists, notes and `personInAlbum` go on
   naming that identity, and nothing else. No list on a drive changes.
2. **The phone signs one list of its devices.** It holds the person, a counter, up to 8 computers
   (identity and name), and the devices that are not theirs: computers shut out and phones refused. The
   highest counter wins. A list with an equal counter and another text is refused. A device on both
   parts counts as not theirs. Signed under `justus-devices/v1:`.
3. **Who may have a drive is asked for the person.** `decideServing` gets the person a proven
   device belongs to. A computer on the newest list gets what its person gets. A Remove therefore takes
   out both, with one write, and a computer never needs an accept. A computer on no list is a stranger.
4. **The list travels like a membership note**, on `justus/answer/v1`: the phone and its computers show
   it to everybody they share an album with, and those pass on the newest one they have. A computer also
   shows its person's "in" note, so a phone that has not synced yet serves it.
5. **The phone gives its computer the albums.** Over their proven connection it sends the whole set:
   for each album the share key, the Admin's identity, the album keys and the keyring. An album no longer
   in the set is deleted there. The computer writes to no album: it has no drive of its own in one, is on
   no list, and is shown under its person, not counted.
6. **A computer is added with a code that works once.** The computer shows its identity and a random
   secret, as a QR code and as text. Both meet on a topic made from the secret, prove who they are, and
   the phone proves that it knows the secret. The computer then belongs to that person until it is started
   over. A code ends after 15 minutes or at its first use, and the computer can always show a new one.
7. **A computer can name a new phone, and the old phone can refuse it.** The computer signs
   `justus-new-phone/v1:` with the person, the new phone and itself. It gives the new phone the albums at
   once, to look at. Every phone that hears of it waits 24 hours, counted on its own clock from when it
   heard. A list from the old phone that refuses the new one, or shuts out the computer that named it,
   ends the wait, and also undoes a takeover that a phone has made already. So all phones end up with the same answer,
   in whatever order they hear the news. The old phone can also say yes, which ends the wait at once.
   `personDevices` is the machine that decides.
8. **After the wait the new phone is the person.** Standings, and the devices that are theirs, go over to
   its identity. The old phone gets nothing more. Its drives stay in the albums, so its photos stay.
9. **Where the old phone was the Admin, the new one is.** It takes the lists from the computer's copy of
   the Admin's drive onto a drive of its own, with a keyring of its own, and signs which drive that is. A
   phone follows it only when `personDevices` says that this phone is the Admin now, so
   the old Admin's drive needs no last write, unlike in [ADR 0003](0003-admin-handover-by-drive-pointer.md). The share key stays the
   album's name. Invite links that name the old phone end.
10. **Shutting a computer out changes no album key**, as a Remove does not.

## Consequences

- **A computer is trusted.** It can open every photo its person can. Whoever has it can look at what
  it saved. A shut-out stops new photos, and a computer that hears of it deletes the albums. One that never connects
  keeps what it had.
- **A thief with the computer can name a phone of their own.** It sees the albums as the computer does.
  It becomes the person only when the old phone says nothing for 24 hours, so a phone that is off that
  long can lose its place. It gets it back when it is on again and refuses: the no still counts.
- **Changes the wrong phone made as Admin in between are not undone.** Phones go back to the old
  Admin's drive and its lists.
- Whoever holds the unlocked old phone decides. App lock is the protection there.
- The people in an album learn the names of each other's computers and that they belong together.
- The phone's secret keys never leave it. Copying them to the computer would bring a phone back
  with no takeover at all, but a stolen computer could then act as the person for good.
- A computer added the old way, as a member of each album, goes on working. When its person adds it with a
  code, the Admin's phone takes it off the lists it can write.
- **Older versions** drop the new messages. Version 1.4.0 and older speak another peer protocol and do not
  sync with 2.0.0 at all, and this comes with 2.0.0, so the peer protocol stays 8. A test
  build of 2.0.0 from before this gives a computer nothing until it is updated.

## Rejected

- **The phone joins the computer to each album.** In an album of somebody else, that Admin is asked once
  per computer, and a Remove can leave the computer behind.
- **A person key that signs every device, the phone too.** It would have to live somewhere when the phone
  is lost, and every list and note would change to name it.
- **New album keys on a shut-out.** Only the Admin of each album can make them, and people who stay
  would pay for it, which ADR 0006 ended.
