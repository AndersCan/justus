# 8. An Originals album keeps every photo as it was picked, and phones ask before they clear one

Status: accepted (2026-12-27). Changes point 7 of [ADR 0006](0006-remove-by-list.md) for photos
that are not on the phone.

## Context

An album holds a smaller copy of every photo, without the place and the camera data. That is right
for sharing and wrong for keeping: the original stays on one phone, and HDR is lost. Originals are
large, not every phone can open every format, and there is no server to hold the only good copy.

## Decision

1. **A second kind of album, and the usual one.** The Admin picks the kind when the album is made; Originals
   is chosen first, smaller copies is the other choice. `/folder.json` says
   `kind: "originals"`; no `kind` means copies, as before. The first kind a phone reads stays. A phone
   that reads a kind it does not know, or has not read the file, adds nothing and fetches nothing ahead.
2. **The bytes are never changed.** `/photos/<id><ext>` is the picked file. Its record says what it
   is: format, size, sides, HDR. Everybody in the album, now and later, gets the original with its
   place and camera details, and before the first add to an album a phone says so. Nothing is copied into
   or out of such an album, and it never moves to new drives.
   _Changed 2026-12-29: everybody in the album, also who can only look, can share and save every photo there
   outside Justus: the picked file, with its place and camera details. Of videos, each person only their own.
   A photo that is not on the phone is fetched first. Copying between albums stays off.
   The Admin can turn this off for one person: [ADR 0012](0012-sharing-per-person.md)._
3. **Videos stay the smaller copy.** They go the same way as in a Copies album: no `original` record
   and no clearing. Full-size videos are looked at separately later.
4. **Headers are read before a photo is opened.** Only headers, with limits on size, sides and parts.
   A file that fails is never opened, converted or counted as held.
5. **Only a note counts as having a photo.** `/held/<id>` in a phone's own drive says: whole, here and
   not being cleared. That goes for the phone that added it too.
6. **A phone asks before it clears.** It takes its notes back, asks the connected phones, and deletes
   only what another phone, proven and in the album, says yes to within 10 seconds. The ask
   names each photo's drive; a copy on another drive is no yes. No yes: the photo stays. There is no
   way to clear anyway. Notes go first, so two phones that clear at once cannot count on each other. `cleared.json` lists the photos this phone cleared or is clearing. At the
   start, a listed photo that is still whole is always kept: its note comes back and it leaves the
   list. What is left of any other is deleted. So a list that a power cut brought back can only cost
   a second clear, never a copy.
   A phone that said yes counts that photo as on no other phone for 10 minutes, and for 10 more after the app
   starts: the yes is in `said-yes.json` before it is sent, and one that cannot be saved is a no. A phone that has
   more last copies than the Leave sheet said stays in the album and the sheet asks again. So does one that could
   not tell within 10 seconds, as its notes or a drive could not be read: the sheet says so, and leaving from that
   sheet leaves. A photo whose other phones were not seen for 30 days counts as a last copy here: they may be gone
   for good, and nobody asks them first, as a clear does.
7. **A phone that cannot show a format converts it for itself.** It fetches the original like any other phone,
   so it has it and counts as having it. For its own screen it makes a JPEG in the app's cache, without
   HDR; the last 10 are kept until Justus starts again. The JPEG is sent to nobody, and the
   original is not changed. A phone that cannot make one, or a computer without a converter, keeps showing the
   small copy and says so. A cleared original is not fetched again for a phone known to be unable to show it.
   _Until 2026-12-29 such a phone did not fetch the original: it asked other phones for a JPEG, which had to keep HDR
   and was stored under `/made` in the maker's drive. That is superseded, and no release had it: a photo waited for a
   phone that could open it, and the phone that asked could not check that the JPEG showed the same picture. Phones
   delete what test builds left under `/made`._
8. **Coming back after a Remove** (ADR 0006, point 7): when the phone goes on with another drive, it
   copies its photos over first. A photo that is not on the phone is fetched when a connected phone has
   it, for as long as bytes keep coming (5 seconds without any end it). One that does not come is left
   out and named, and no longer stops the copy. It comes back when a phone that has it connects later, also
   a phone of somebody who is blocked, as blocking does not stop drives between members. Putting the line
   away does not give the photo up; picking the same file again does. The lists name the old drive no more,
   so each phone saves which drives left them (the last 100) and gives these like any drive of the album:
   only to people who are in it.

## Consequences

- Nothing here has been judged on a phone's screen yet: not how HDR looks, not how long a JPEG takes,
  not how much space comes back.
- An album made while copying photos from another album holds smaller copies, and nothing is asked.
- A photo shared to Justus from another app goes into an Originals album as the file that app gave, after the same
  notice as a pick. On Android such a file may be 50 MB at most, and one the phone cannot open is left out; the picker
  takes both. Justus is not in the share menu of an iPhone.
- Place and camera details reach everybody who is let in later as well, and whoever they pass the photo on to.
  It cannot be taken back.
- Clearing needs another phone that is on. Somebody alone in an album can never clear.
- A yes is another phone's word. That phone can be lost the next day, or be a changed app that lies.
- A member who may add can copy an id; that photo is then never cleared. Nothing is lost.
- A photo converted on a phone is shown there without HDR. An older Android that cannot read HEIC shows only the
  small copy.
- A photo cleared on the phone that comes back with another drive is gone from the album until a phone
  that has it connects. A phone cannot give it when its app was too old to save the old drive at the Remove, or when
  more than 100 drives left the lists since.
- Copies albums behave as before.
- Two new kinds of message on the answer channel: phones that know them and phones that do not must not
  meet, so this comes with a new peer protocol number.
