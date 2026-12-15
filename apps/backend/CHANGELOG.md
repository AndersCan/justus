# Changelog

## 0.1.1

<sub>2026-12-15</sub>

- _(patch)_
  Keep put-away entries whose viewer drive is not read yet, keep the earlier answer when a failed accept rolls back, and drop put-away asks that are no longer waiting.

## 0.1.0

<sub>2026-12-12</sub>

- _(minor)_ An Admin's phone can hand the album to a Collaborator's phone, which then becomes the Admin.
- _(minor)_ Ada's phone finishes leaving once Ben's phone has the album, or she calls the handover off.
- _(patch)_ [developer]: The backend can remove shared batches from the inbox once their photos are in an album.
- _(patch)_ [user]: Photos you add together show in the order you picked them, first picked on top, on every phone.
- _(patch)_
  A phone counts only the Admin's deletes as photos it still has to drop, and takes such a photo out of its record once its bytes are gone.
- _(patch)_ Phones note who the Admin let into an album after them, ready for the album page to show.
- _(patch)_ People who stay after a Remove keep the time they were let in, so no one reads a false joined line.
- _(patch)_ The next Admin's phone fetches the old Admin's photos before the handover.
- _(patch)_ A Viewer whose phone had not yet followed a handover now follows the new Admin and joins a later move.
- _(patch)_ A Viewer can ask the album's Admin to let them add photos (backend).
- _(patch)_
  [user]: A phone with many photos shows all of them again, and new photos keep appearing, instead of the photo list going stale.

  `photos.list` answers in pages of at most 48 KB of photo JSON (`next` names where the next page starts), so a big list no longer goes over ekrooh's 64 KB invoke header and fails. The web joins the pages (#1002).

- _(patch)_
  `photos.list` pages after the first are cut from the list page one read (`listId`), so a photo deleted between pages no longer pushes another out of the gallery, and a load reads the store once instead of once per page. A `next` that does not move forward now fails the load instead of quietly showing only page one.
- _(patch)_ Album summaries and join requests name the earlier Admin who made each invite link (madeBy).
- _(patch)_
  Put a Viewer's ask to add photos away on the Admin's drive, read it on the Viewer's phone, and let the Viewer ask again as a new ask.

## 0.0.1

<sub>2026-11-14</sub>

- _(patch)_ Storage can delete a device's copy of the bytes of files a drive no longer has.
