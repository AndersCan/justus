# 9. A person has devices: one signed list says which computers are theirs

Status: accepted (2026-12-28). Context: #1893. Builds on [ADR 0006](0006-remove-by-list.md)
and [ADR 0007](0007-helper.md).

## Context

Every device is its own member. So a person's own computer joins each album like a stranger, the
Admin accepts it each time, a Remove can leave it behind, and nothing connects it to the phone it
belongs to. When that phone is lost, its albums are lost with it, although the computer has every
photo.

## Decision

How a new phone takes the place of a lost one is [ADR 0011](0011-a-lost-phone.md).

### Who is who

1. **The person is the identity of their first phone, for good.** Album lists, notes and `personInAlbum`
   go on naming it. To decide who gets an album, a device that is theirs is looked up as that person.
   This is only for being served: a message counts only from the phone that speaks for the person, never
   from a computer.
2. **The phone signs a device list** (`justus-devices/v1:`): the person, itself, a counter, up to 8
   computers (identity and name) and the computers it shut out. Counters are compared only between lists of one
   signer. Of two lists with one counter, a computer named by only one is dropped. Shut-outs only
   grow. The text is at most 8 KB: when it is full, no computer can be added, but one can still be shut out.
3. **The computer agrees** (`justus-my-person/v1:`: the person, itself, a counter). A computer on a list
   without its own word is nobody's, and its newest word names one person. So nobody can claim somebody
   else's phone or computer.
4. **`decideServing` asks for the person.** A computer gets what its person gets, so one Remove takes out both,
   and a computer needs no accept. A computer that was also let into an album the old way keeps its place there, but that
   place can only take away: it is out when it or its person is out. That stays so when a later list of that person
   does not name it: a computer that is nobody's now is out where somebody is whose it was. News about a person looks
   again at the connections of all their devices, and a shut-out cuts a connection off at once, as a Remove does.
   Remove also takes the place of a computer they took off their list before. A block of any phone this device
   follows as the person's covers all of them and their computers, also those they took off their list, and a
   new phone that broke: one this device followed until it followed another that the same computer named after it.
   A block of any other new phone covers that phone and its computers only: one that still waits, that this device
   never followed, or that lost to one another computer named. So does a block of one that was followed, once the
   old phone says no to it or yes to another. That is a way round a block for whoever still has the old phone. It
   stays, because silence also lets in a phone that a stolen computer named, and a block of that one must not
   reach the person.

### How it travels

5. **One bundle per person** on `justus/answer/v1`: the newest list and the computers' words. Devices show it to
   everybody they share an album or a friend topic with, and those pass on the newest they have. A
   computer also shows the "in" note of its person, and gets the notes about them.
6. **The phone gives its computer the albums** over their proven connection: for each the share key, the
   Admin's identity and drive, all album keys with their ids, the keyring and the person's "in" note, and also the
   names and identities of the friends, but no friend topic: whoever is on one sees when that friend is on. When an album gets a new
   key while the phone is off, the computer waits for the phone.
7. **A computer deletes an album only when its person's phone says "left" or "deleted" about that album, and only
   30 days after.** On an "out" or a shut-out it gets nothing more and shows nothing, and keeps what it has, as a removed
   phone does today. An album missing from what the phone gives is kept: a phone that is just starting must not
   empty the only copy.
   What the person added to an album and then deleted, or the Admin took out, stays on the computer as plain
   files for 30 days too, for who did not mean it: the album shows it no longer and nobody gets it. What
   somebody else deleted goes at once, as on a phone.
   Both 30 days are counted while the computer looks, at each start and every six hours, and one look takes off a day
   at most. A clock that was wrong or jumps ends nothing at once, and a computer that is often off keeps things longer.
8. **The computer has a role of its own, `ownComputer`**: no drive in the album, no ask, on no list, and shown
   under its person, not counted. It tells its person's phone what it holds, so that phone can say how many
   photos are left to save. With each count it says up to which version of the phone's own drive in the album it
   listed, so the phone knows which of its photos the count is without.
   Somebody at the computer can switch an album off there (2027-01-02). All are on at first, also new ones, and the
   choice is made on the computer only. It fetches nothing more of an album that is off, keeps what it has of it, and
   tells the phone so with its count (`isOff`). Such a count is never 0, so a phone from before `isOff` does not
   take the album for saved.
   **A phone can be one too** (2027-01-02, #1944). Somebody with a second phone adds it as they add a computer, and
   everything here holds for it. Its word and the list say that it is a phone (`isPhone`), which only changes its
   name and picture. Only a phone without an album, an ask, a friend or a computer of its own shows a code, as what was on it
   would have no person after that. It uses no mobile data until somebody there allows it for an album, and it saves
   only while Justus runs, as a phone stops an app that is not open.

### Adding a computer

9. **With a code that works once.** The computer shows its identity and a random secret, as a QR code
   and as text. Both meet on a topic made from the secret and prove who they are. The phone proves first that it
   knows the secret, with a hash over the secret and both identities. Before that it asks for its own unlock, if it has
   one: whoever holds the unlocked phone could else give every album to a computer of theirs. The
   computer then belongs to that person until it is started over. A code ends after 15 minutes or
   at its first use, and the computer can always show a new one. Starting over deletes everything Justus saved
   on the computer, its key too, the next time Justus opens: it is then a new computer to everybody.
10. **An Admin's own computer can be their helper** (ADR 0007) without being a Collaborator, in every album they are
    Admin of but one it was taken out of. It needs no "in" note of its own in the Admin's letter: that it is theirs, by rules 2
    and 3, is why the asker takes the album from it. A shut-out ends the help at once.

### Shutting out

11. **A shut-out changes no album key**, as a Remove does not.

## Consequences

- **A computer is trusted.** It can open every photo its person can, and whoever has it can look at what it
  saved. A shut-out stops new photos and takes back nothing.
- **A shut-out counts for a device only once it heard of it.** There is no server to ask. A device that was off, or
  is new in the album, can hear the older list from the shut-out computer first, and gives it photos until
  another device brings the newer list.
- **A computer its person took off the list can keep a place of its own** where the Admin's phone does not know
  whose it was: it never heard so, or the computer joined after the Remove. The Admin then let it in as
  somebody of their own, sees it in the album and can remove it. Who joins later hears whose it was only until
  four newer lists came, and else goes by the Admin's lists. Sending more lists only raises that number, and
  words that no list names would let anybody fill the room and keep a real computer out.
- Whoever holds the unlocked phone can shut a computer out, but cannot empty it: that takes 30 days.
- The people in an album learn the names of each other's computers and that they belong together.
- The phone's secret keys never leave it. The album keys do, to the person's own computers.
- **Older versions** drop the new messages. 1.4.0 and older speak another peer protocol and do not sync with
  2.0.0 at all, and this comes with 2.0.0, so the peer protocol stays 8. A test build of 2.0.0 from before
  this gives a computer nothing until it is updated.

## Rejected

- **The phone joins the computer to each album.** In an album of somebody else, that Admin is asked once per
  computer, and a Remove can leave the computer behind.
- **A person key that signs every device, the phone too.** It would have to live somewhere when the phone is
  lost, and every list and note would change to name it.
- **A shut-out computer deletes its albums.** A thief keeps it off the network, so only an honest computer would
  ever do it, and an unlocked phone in the wrong hands could empty every copy at once.
- **New album keys on a shut-out.** Only the Admin of each album can make them, and people who stay would pay
  for it, which ADR 0006 ended.
