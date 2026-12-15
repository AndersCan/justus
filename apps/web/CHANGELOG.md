# Changelog

## 0.1.1

<sub>2026-12-15</sub>

- _(patch)_ [user]: The copied invite note again says you accept each person who asks.
- _(patch)_ Open Members from the album at its top, so its header stays visible.
- _(patch)_ The waiting screen of a join request now shows the close line after the code.
- _(patch)_ [user]: Undo on a deleted photo now keeps it, even when you delete the same photo again right after.
- _(patch)_ The join-request card tells the Admin to ask for the three words when unsure who is asking.

## 0.1.0

<sub>2026-12-12</sub>

- _(minor)_
  [user]: When several people ask to join, you can let them all in at once so they can add photos, not only to look.
  `requests` machine: `ACCEPT_ALL_AS_VIEWERS` is now `ACCEPT_ALL { folderId, requesterKeys, role }` and `ALL_ACCEPTED_AS_VIEWERS` is now `ALL_ACCEPTED { count, role }`.
- _(patch)_ Web app lists photos shared in from other apps at start and when the host says so.
- _(patch)_ [developer]: The backend can remove shared batches from the inbox once their photos are in an album.
- _(patch)_
  [developer]: A flow machine decides when shared photos ask which album they go to, and removes them from the inbox once added or dismissed.
- _(patch)_
  [developer]: The "Add 3 photos to" sheet lists the albums she can add shared photos to; Not now removes the shared photos from the inbox.
- _(patch)_ [user]: Share photos to Justus from Google Photos or Files, tap an album, and they are added to it.
- _(patch)_ [user]: Photos you add together show in the order you picked them, first picked on top, on every phone.
- _(patch)_ A pickedPhotos flow holds photos picked on Photos until an album is tapped.
- _(patch)_ The album sheet also takes photos picked inside Justus; one sheet shows at a time.
- _(patch)_ An answer for another request no longer restarts a link check or a send that is running.
- _(patch)_
  Design v0.2.0: the synced copy has a lock file and one stylesheet (design.css, replacing theme.css), components take the shared size/tone/variant names, and the album page frame (views/album-full.ts) is app code.
- _(patch)_
  [user]: A phone with many photos shows all of them again, and new photos keep appearing, instead of the photo list going stale.

  `photos.list` answers in pages of at most 48 KB of photo JSON (`next` names where the next page starts), so a big list no longer goes over ekrooh's 64 KB invoke header and fails. The web joins the pages (#1002).

- _(patch)_
  `photos.list` pages after the first are cut from the list page one read (`listId`), so a photo deleted between pages no longer pushes another out of the gallery, and a load reads the store once instead of once per page. A `next` that does not move forward now fails the load instead of quietly showing only page one.
- _(patch)_ The Admin's album page shows a card for each Viewer asking to add photos, with one tap to let them.
- _(patch)_
  The join machine keeps the asks it sent in its own context, so its board page plays an answer that arrives after the waiting screen closed.
- _(patch)_ [user]: Tapping Paste before you copy a link now shows the three steps for copying it, not a red error.
- _(patch)_
  Cards, section headings and the coral add button are built from the shared design components; the amber cards use a warning card class.
- _(patch)_
  Copy edit mode counts characters (an emoji is one), saves text split across request chunks as typed, and a saved edit no longer hides a later en.json change.
- _(patch)_
  [user]: A photo you delete and then reload the page within its Undo window stays deleted: the delete is sent when the album shows again.
