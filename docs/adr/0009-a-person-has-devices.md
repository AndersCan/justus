# 9. A person has devices: one signed list says which computers are theirs

Status: accepted (2026-12-28). Context: #1893. Builds on [ADR 0006](0006-remove-by-list.md)
and [ADR 0007](0007-helper.md).

## Context

Every device is its own member. So a person's own computer joins each album like a stranger, the
Admin accepts it each time, a Remove can leave it behind, and nothing connects it to the phone it
belongs to. When that phone is lost, its albums are lost with it, although the computer has every
photo.

## Decision

### Who is who

1. **The person is the identity of their first phone, for good.** Album lists, notes and `personInAlbum`
   go on naming it. A device that is theirs is looked up as that person before any such question is asked.
   A takeover changes which phone speaks for the person, never the name.
2. **The phone signs a device list** (`justus-devices/v1:`): the person, itself, a counter, up to 8
   computers (identity and name), the computers it shut out, the phones it refused and the phones it said
   yes to. Counters are compared only between lists of one signer. Of two lists with one counter,
   the parts that take away are joined and a computer named by only one is dropped. Refusals and
   shut-outs only grow. The text is at most 8 KB: when it is full, no computer can be added, but one can
   still be shut out.
3. **The computer agrees** (`justus-my-person/v1:`: the person, itself, a counter). A computer on a list
   without its own word is nobody's, and its newest word names one person. So nobody can claim somebody
   else's phone or computer. An identity with a place of its own in an album is judged by that
   place: its own "out" always wins, and somebody else's list never changes it.
4. **`decideServing` asks for the person.** A computer gets what its person gets, so one Remove takes out both,
   and a computer needs no accept. An "out" about any phone the person has had counts for the person.
   News about a person looks again at the connections of all their devices, and a shut-out
   cuts a connection off at once, as a Remove does.

### How it travels

5. **One bundle per person** on `justus/answer/v1`: the newest list of each of their phones, the computers'
   words, and the texts of a takeover. Devices show it to everybody they share an album or a friend topic
   with, and those pass on the newest they have. A computer also shows the "in" note of its person, and gets
   the notes about them: an "out" for the person is one for the computer, which then deletes the album.
6. **The phone gives its computer the albums** over their proven connection: for each the share key, the
   Admin's identity and drive, all album keys with their ids, the keyring, the person's "in" note, and also the
   friends with their topics. An album is deleted there only on a word about that album ("left" or
   "deleted"). One that is missing is kept: a phone that is just starting, or a new one, must not empty the only
   copy. When an album gets a new key while the phone is off, the computer waits for the phone.
7. **The computer has a role of its own, `ownComputer`**: no drive in the album, no ask, on no list, and shown
   under its person, not counted. It tells its person's phone what it holds, so that phone can say how many
   photos are left to save.

### Adding a computer

8. **With a code that works once.** The computer shows its identity and a random secret, as a QR code
   and as text. Both meet on a topic made from the secret and prove who they are. The phone proves first that it
   knows the secret, with a hash over the secret and both identities. The
   computer then belongs to that person until it is started over. A code ends after 15 minutes or
   at its first use, and the computer can always show a new one.
9. **An Admin's own computer can be their helper** (ADR 0007) without being a Collaborator. One that was added
   the old way comes off the lists its person's phone can write once it is added with a code.

### A lost phone

10. **A computer names a new phone, and the new phone agrees** (`justus-new-phone/v1:`: the person, the phone it replaces, the
    new one and the computer, signed by both). It gives the new phone the albums at once, to look at. A phone that already is somebody, a computer, a phone that was replaced before, or a refused one
    is never taken for a new phone.
11. **Every phone that hears of it waits 24 hours**, from the saved time it first heard, and nothing starts the
    wait again. Silence is then a yes. While two new phones are named for one phone, silence decides
    for neither: one of them needs the old phone's yes.
12. **A no always wins, in whatever order it is heard.** The old phone refuses the new one, or shuts out the computer that
    named it, and that shut-out covers every phone the computer ever named. A no of an earlier phone beats every list of a later
    one. It also undoes a takeover that was made: the chain of phones is cut back to before it, and every
    note, standing and drive that rests only on the refused phone is dropped. A yes of the old phone is
    final. `personDevices` is the machine that decides all this.
13. **The new phone gets a drive in each album like a new Collaborator.** The Admin's phone adds it to the lists by itself.
    Until then the new phone can look but not add. The old phone's drives stay, so its photos stay.

### A lost Admin's phone

14. **The new phone becomes the Admin after the wait.** It copies the Admin's lists from the computer to a drive of
    its own: `/members.json`, `/viewers.json`, `/folder.json`, `/removed.json`,
    `/removed-people.json`, `/earlier.json`, `/former.json` and `/links.json`, with `/members.json` last, and only from a whole copy. It makes a keyring
    of its own, puts the old Admin's drive in `/earlier.json`, and signs which drive is the Admin's now
    (`justus-admin-drive/v1:`).
15. **Other phones follow that text only when `personDevices` says this phone speaks for the Admin.** The old
    drive needs no last write, unlike in [ADR 0003](0003-admin-handover-by-drive-pointer.md). They take the drive into the album first, and
    check that its `/device.json` proves the new phone. The share key stays the album's name. Invite links of the
    old phone end.
16. **A Remove outlives a takeover.** "Out" notes the old phone signed still count, the new phone gathers them and signs
    its own "out" before any "in", and an entry on a copied list never beats an "out".
17. **An Admin by silence cannot delete the album for 30 days**, unless the old phone says yes. The other phones
    enforce it, since a deleted copy is the one thing a later no cannot bring back.

### Shutting out

18. **A shut-out changes no album key**, as a Remove does not.

## Consequences

- **A computer is trusted.** It can open every photo its person can, and whoever has it can look at what it
  saved. A shut-out stops new photos, and a computer that hears of it deletes the albums. One that never connects keeps what it had.
- **A thief with the computer can name a phone of their own.** It sees what the computer sees. It speaks for the
  person only when the old phone says nothing for 24 hours, so a phone that is off that long can lose its
  place. It gets it back when it is on and refuses.
- People a thief let in as Admin leave again with the no. Photos somebody deleted in between stay deleted.
- Whoever holds the unlocked old phone decides. App lock is the protection there.
- The people in an album learn the names of each other's computers and that they belong together.
- The phone's secret keys never leave it. Copying them to the computer would bring a phone back without any
  takeover, but a stolen computer could then act as the person for good.
- Two devices never write one drive, so two that act for one Admin cannot fork a list.
- **Older versions** drop the new messages. 1.4.0 and older speak another peer protocol and do not sync with
  2.0.0 at all, and this comes with 2.0.0, so the peer protocol stays 8. A test build of 2.0.0 from before
  this gives a computer nothing until it is updated.

## Rejected

- **The phone joins the computer to each album.** In an album of somebody else, that Admin is asked once per
  computer, and a Remove can leave the computer behind.
- **A person key that signs every device, the phone too.** It would have to live somewhere when the phone is
  lost, and every list and note would change to name it.
- **Moving the person's place in each album to the new phone's identity.** The lists still name the old one,
  so the next read of a list would take the person out, and a later Remove would miss them.
- **New album keys on a shut-out.** Only the Admin of each album can make them, and people who stay would pay
  for it, which ADR 0006 ended.
