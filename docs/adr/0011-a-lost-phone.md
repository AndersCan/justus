# 11. A lost phone comes back through the person's computer

Status: proposed (2026-12-28). Context: #1893. Builds on [ADR 0009](0009-a-person-has-devices.md).

## Context

A person's computer has all their albums. When the phone is lost, a new one should get them back from there, also
as Admin. There is no server to ask, so the other phones must decide by themselves who is right: the new
phone, or an old one that says no. A stolen computer must not be enough to become the person.

## Decision

### Naming

1. **A computer names a new phone, and the new phone agrees** (`justus-new-phone/v1:`: the person, the phone it
   replaces, the new one, the computer and a counter, signed by both). It gets the albums at once, to look at. A phone that signed
   an earlier takeover, that is a computer, or that was refused is never taken. A place in an
   album does not count against it.
2. **The newest naming of one computer replaces its earlier ones** until one is decided, so a new phone that breaks
   too can be replaced. While two computers name different phones, silence decides for neither.

### Deciding

3. **Every device that hears of it waits 24 hours.** Only time in which it was connected to another device counts, from the saved time it first
   heard. Before it decides, it asks those it is connected to for a no. Silence is then a yes. Devices pass on
   what was decided.
4. **The old phone can say no**, by refusing the new phone or by shutting out the computer that named it. The shut-out
   covers every phone that computer named to replace the phone that signs. A no heard within 30 days
   after the takeover undoes it. After that it stops the new phone, but keeps its photos and the people it let in.
5. **The old phone can say yes**, with its screen lock. That ends the wait and beats a later shut-out of the
   computer, but not a no that names the phone, within the same 30 days.
6. **The replaced phone gets nothing more** once the takeover is decided. It can still say no.

### The first 30 days after a silence

7. **Nothing the new phone says makes any device delete** an album or a photo, and it cannot shut out a computer. What
   it deletes is hidden, and goes after the 30 days.
8. **A no hides, it does not delete.** Drives that rest only on the refused phone are hidden and not served.

### Notes

9. **Every device keeps the newest note of each phone in the chain**, not one per person, and works out who is in from
   the notes that count. So a no can put back what was.
10. **A Remove signs an "out" for the first phone and for every phone in the chain.** Only the Admin takes it back.
    An "out" about a refused phone alone does not count for the person.

### The albums

11. **After the wait the new phone gets a drive in each album**, with the role the person has. The Admin's phone adds it by
    itself. The old phone's drives stay, so its photos stay.
12. **An Admin's new phone** copies the lists of the old Admin's drive to one of its own, with `/members.json` last, and
    signs which drive is the Admin's now (`justus-admin-drive/v1:`) and which version of the old one it copied. A phone that read a newer version
    gives it to the new phone first, and follows only when that is copied: an old copy must not take
    people out. "Out" notes beat every entry of a copied list.
13. **The new phone makes a new friend link and new topics with its friends.**

## Consequences

- A thief with the computer sees what the computer sees. They speak for the person only when the old phone is silent for a
  day, cannot make anything be deleted for 30 days, and lose it all when the old phone refuses.
- Whoever holds the unlocked old phone can refuse. App lock is the protection there.
- A person whose two computers name different phones can look at their albums, but not add, until one naming is taken back.

## Rejected

- **Copy the phone's secret keys to the computer.** The new phone would be the same phone and nobody would have to
  decide anything, but a stolen computer could act as the person for good, and two phones that write one
  drive break it.
- **A person picks who vouches for them.** Safer against a stolen computer, but it needs other people to do
  something first, and most would not.
