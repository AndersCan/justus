# 12. The Admin can turn Sharing off for one person in an album

Status: accepted (2026-12-29). Changes point 2 of [ADR 0008](0008-originals-albums.md): not everybody in an Originals album
can save and share its photos any more.

## Context

Everybody in an Originals album can save and share what others added. An Admin wants to let somebody in who only
looks. It cannot be made certain: another phone can take a photo of the screen, and whoever has a photo on their
phone can change the app. So this is a best effort against the easy ways, and nothing in the app says more.

## Decision

1. **One yes or no per person per album**, on by default. The Admin sets it on the card of somebody who asks to join, and later on that
   person's page. An accept that shows no card, such as that of an invited friend, goes by what is saved for them, or is on.
2. **It is `isSharingOff: true` on the person's entry** in `/members.json` or `/viewers.json`. No field means on. Every drive a person has in the
   album says the same: a role change carries it over, and a new phone gets it from the drive it stands beside.
3. **Off means, on every device of that person:** no share and no save of what others added. Their own photos, also those from a
   lost phone, go out as before. The backend refuses the copy; the page only leaves out the buttons. Each device goes by the
   entries of its person, so a computer, which is on no list, follows them too. It keeps the last word it read in its own album record.
4. **On a phone, off also blocks screenshots and recordings** while the album's page or one of its photos is open. Android has
   one flag for a window, so the app lock and this ask for it together. An iPhone has no such setting: the page's layer is
   lent to the canvas of a secure text field while the field turns secure, and iOS then leaves the layer out. That canvas is private to iOS. When it is missing nothing
   is blocked, and the app goes on.
5. **A computer blocks no screenshots**, and no text says it does.
6. **An album of smaller copies has the same switch.** Nobody saves or shares what others added there, so off blocks only
   screenshots, and the switch and the person's line say just that.
7. **Only the Admin and the person see it in the app.** The person has one line in the album's menu.

## Consequences

- The lists are files that everybody in the album can read, so a changed app can show who has it off. Accepted.
- An album page that lists every album shows small copies, and a screenshot of it works.
- What somebody saved before the Admin turned it off stays with them.
- A photo that waits to be shared or saved when it is turned off is removed from the phone's share folder, unless it is their own.
- After the Admin loses their phone, nobody leads the album (ADR 0011, rule 10), so nobody changes Sharing there either. The
  new phone's own albums start with it on.
- Off on one drive of a person is off for all their devices, and the Admin's page shows it so. An Admin's phone that does not know
  yet that two entries are one person shows both, and each has its switch.
- A test build of 2.0.0 from before this ignores the field: that person can still save and share. On an Admin's phone such a build also
  loses it: from every Viewer when it writes their list, and from a Collaborator when it makes them a Viewer.
- No new peer protocol: 8 is on no release yet.
