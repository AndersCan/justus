# 11. A lost phone comes back through the person's computer

Status: accepted (2026-12-28). Context: #1893. Builds on [ADR 0009](0009-a-person-has-devices.md).

## Context

A person's computer has all their albums. When the phone is lost, a new one should get them back from there, also
as Admin. There is no server to ask, so the other phones must decide by themselves who is right: the new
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
   Until the new phone's list says something of the computer that named it, the list before it counts. A computer the new phone's list lacks can show a code and be added again.
8. **For 30 days after a silence nothing the new phone says makes any device delete** an album or a photo of
   somebody. Nor does it before the silence is over. Each device enforces that for itself, and the new phone does not offer it. After a yes there is no such wait.
9. **The new phone gets a drive in each album**, with the role the person has. The Admin's phone adds it by itself. The old phone's
   drives stay, so its photos stay. The person is shown once.

### An album the lost phone was Admin of

10. **The new phone makes a drive of its own the Admin's**: with a copy of the lists, the old drive among the earlier ones,
    and a signed word which drive it is (`justus-admin-drive/v1:`). Others follow it as they follow a handover (ADR 0003), once they decided
    for the new phone. The album keeps its key, so a no can put everything back.
    The new phone saves that it leads before it does: one that stopped earlier copies the lists again, and nobody changed them since. It does not know
    whom the lost phone had picked as helper (ADR 0007), so its Admin is told once that there is none.
    An album the lost phone had handed on (ADR 0003) goes to the Admin named there, and the new phone does not lead it.
11. **Each device keeps what it knew before it followed**: the Admin's drive, the notes and who was in. A no puts that back.
12. **Nobody is let back in or lost by an old copy.** An "out" of the old Admin stands until the new one signs an "in" by hand.
    When the new phone reads somebody on the old drive who is missing from its copy, and nobody took them out, it adds them. A role the lost phone changed after the copy counts too, until the new phone changes it.
    Not taken over: a new album name, and an earlier Admin's drive listed after the copy. The Admin can name the album again.
13. **The new phone makes new links**, for the albums and for friends. Those of the lost phone end.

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
- For somebody else's album, photos from the lost phone can only be taken out by the Admin.

## Rejected

- **Copy the phone's secret keys to the computer.** The new phone would be the same phone and nobody would have to
  decide anything, but a stolen computer could act as the person for good, and two phones that write one
  drive break it.
- **A person picks who vouches for them.** Safer against a stolen computer, but it needs other people to do
  something first, and most would not.
- **Undo only within 30 days, and count only time a device was connected.** Two devices would then end with
  different answers for good, and a phone that is open five minutes a day would wait for most of a year.
- **A new album with a new key**, as after a handover. The lost phone could not come back into it after a no.
