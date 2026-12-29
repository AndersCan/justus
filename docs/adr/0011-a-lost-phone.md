# 11. A lost phone comes back through the person's computer

Status: accepted (2026-12-28). The same day the new phone stopped leading the albums of the lost one (rule 10, and why under "Rejected"). Context: #1893. Builds on [ADR 0009](0009-a-person-has-devices.md).

## Context

A person's computer has all their albums. When the phone is lost, a new one should get them back from there. There is no server to ask, so the other phones must decide by themselves who is right: the new
phone, or an old one that says no. A stolen computer must not be enough to become the person.

## Decision

### Naming

1. **A computer names a new phone, and the new phone agrees**, by one text they both sign (`justus-new-phone/v1:`: the
   phone it replaces, the new one, the computer and a counter). The phone signs first; the computer signs last and saves the naming before it sends it. The computer must be on the list of the phone it
   replaces; a new phone that broke before it signed a list has the computers of the one before it. A phone can be named
   for one person only, and not after it was lost itself. The new phone must be new: one that is in an album, has a computer, or is one, says no by itself.
   Another device does not take one it already follows for the new phone of somebody else, nor one it knows whose own list lacks the computer that names it.
2. **The new phone stands for the old one.** It keeps its own identity and gets what the person gets, at once, to look
   at. Album lists and notes go on naming the person's first phone. When the new phone is lost too, the next one stands for it: a chain.
3. **The newest naming of one computer counts**, so a new phone that breaks at once can be replaced. While
   two computers name different phones, silence decides for neither, unless one of these phones shut out the other computer. Nor does it
   for a computer that names one phone after the other (16).

### Deciding

4. **Every device decides by itself, 24 hours after it first heard**, by its own clock and while it is connected to somebody.
   Silence is a yes.
5. **The old phone can say yes or no** (`justus-phone-answer/v1:`). It can also shut out the computer: then nobody that
   computer named to replace this phone counts. A yes ends the wait, and
   wins over a silence that let in another phone. **A no always wins, however late:** it undoes the takeover, with everybody named to
   replace that new phone, and holds when a computer names the same phone again. Of two phones one computer named, the first can say no to the second as well: who followed the
   first goes back to it, and for others silence decides for neither. Its yes counts for nothing.
6. **The replaced phone gets nothing more**, and shows only that its albums are on the new phone, with a no and a
   way to start over. It keeps what it has until then. When it was an Admin's helper that ends, and the Admin is told and picks one again.

### After the takeover

7. **The person's computers move to the new phone**: each gives it a new word (ADR 0009, rule 3), and the new phone
   signs a list of its own with them on it. Nobody listens to the list of a phone
   that was refused (one that was replaced still counts), so a no sends them back, also those it shut out.
   Until the new phone's list says something of the computer that named it, the list before it counts. A computer the new phone's list lacks can show a code and be added again. When somebody there
   asked to delete everything before, that comes first: it stays the person's removed computer until its next start,
   nobody can add it, and only whoever sits there can take it back.
8. **For 30 days after a silence nothing the new phone says makes any other device delete** an album or a photo of
   somebody, also not in an album it made. Nor does it before the silence is over. Each device enforces that for itself, and the new phone cannot leave an album that came back. After a yes there is no such wait.
9. **The new phone gets a drive in each album**, with the role the person has. The Admin's phone adds it by itself. The old phone's
   drives stay, so its photos stay. The person is shown once.

### An album the lost phone was Admin of

10. **Nobody leads it any more.** The new phone gets no Admin rights: it sees the album and what others add, and offers a new album with the
    same people. For the others nothing changes: they go on adding photos, and the album names the lost phone's person as Admin. Their app says that nobody new can join, and sends no question or report to that Admin. Whoever leaves stays on the lists, and their photos go from every device that hears of it, so not from the lost phone. Nobody can let
    somebody in, remove anybody, change a role or delete the album, as with any Admin who is never there. A no of the old phone makes it the Admin
    again. An album that was handed on can only be looked at, as on every phone (ADR 0003).
    The lost phone can start and act as the Admin before it hears that it was replaced. So each device goes on with the Admin's drive as it held it
    when it first followed the new phone, in the newest version it knew of then (`new-phone/frozen-drive.ts`): nothing written later counts, with no
    date asked, as a wrong clock or a changed app can write any. The version is saved with the album at once. Parts of it that are not here yet still
    come later, from anybody who has them; until then the device shows the newest list that is all here. A part that only the lost phone has comes
    when that phone is there, or never. A device that knew nothing of the drive yet keeps the first version it hears of, whoever tells it, so
    that one can hold what the lost phone wrote after it was replaced. One that heard of the new phone, was off, and starts after the lost phone deleted the album does not follow yet when it
    reads that, and lets the album go. After its yes the photos the lost phone had not sent before come too; the lists and deletes
    stay as they were. A no brings back the drive as it is now.
    A signed "out" counts when somebody else than the lost phone hands it on, as whoever follows the new phone hands on only what they had before; members
    now do that for each other. The removed person can still be named on the list of a device that had not heard of it, but gets nothing from it. A signed "in" waits for a no.
    Accepted: somebody who does not follow yet can hand on a late "out". That person keeps the photos they have, and the Admin can let them in again after a no. After a yes
    only a new album brings them back.
    Also accepted: what the lost phone did just before does not reach a device that had not heard of it. A photo it deleted and a role it changed stay as they
    were there. Whom it let in stays unknown there, also when that was after it was replaced and before its yes. They keep the old album and their photos, and
    need the link of the new album to be with the others again. Its helper takes no requests until a no.
    No message says that another phone leads an album. One from an older test build is dropped, and an album such a build saved with a new phone
    as its Admin opens as it was before (`new-phone/without-takeover.ts`).
11. **The new phone makes new links**, for its new albums and for friends. Those of the lost phone end.

## Consequences

- A thief with the computer sees what the computer sees. They speak for the person only when the old phone is silent for a
  day, cannot make anything be deleted for 30 days, and lose it all when the old phone says no.
- Whoever holds the unlocked old phone can say no, also months later. App lock is the protection there. When it was
  lost and is found by a stranger, removing the computer it knew does the same.
- Photos the lost phone never sent to anybody are gone.
- When a computer is stolen together with the phone, and names a phone before the computer at home does, or at the same time, devices that hear of both
  follow neither. The person can look at their albums, but not add.
- A device that heard of only one of the two for a whole day follows that one, so some devices can follow one phone and some the other.
  An answer of the old phone ends that everywhere.
- For somebody else's album, photos from the lost phone can only be taken out by the Admin. In one the lost phone led, nobody can take out anything but their own.
- A person who says yes on an old phone that still works gives up being Admin of the albums they made there. The question says so.

## Rejected

- **Copy the phone's secret keys to the computer.** The new phone would be the same phone and nobody would have to
  decide anything, but a stolen computer could act as the person for good, and two phones that write one
  drive break it.
- **A person picks who vouches for them.** Safer against a stolen computer, but it needs other people to do
  something first, and most would not.
- **Undo only within 30 days, and count only time a device was connected.** Two devices would then end with
  different answers for good, and a phone that is open five minutes a day would wait for most of a year.
- **The new phone leads the lost one's albums.** Built and taken out again before any release (2026-12-28). A no can come months later, so every device
  had to keep what it knew before and put it back, and the new phone had to copy the lists and keep taking over what the lost one changed last. It was
  the largest part of all this, and it gave a thief with the computer the album after a day. A new album with the same people does the same for the person.
