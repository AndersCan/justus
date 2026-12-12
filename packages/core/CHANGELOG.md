# Changelog

## 0.0.1

<sub>2026-12-12</sub>

- _(patch)_ [developer]: The backend can remove shared batches from the inbox once their photos are in an album.
- _(patch)_ A Viewer can ask the album's Admin to let them add photos (backend).
- _(patch)_
  [user]: A phone with many photos shows all of them again, and new photos keep appearing, instead of the photo list going stale.

  `photos.list` answers in pages of at most 48 KB of photo JSON (`next` names where the next page starts), so a big list no longer goes over ekrooh's 64 KB invoke header and fails. The web joins the pages (#1002).

- _(patch)_
  `photos.list` pages after the first are cut from the list page one read (`listId`), so a photo deleted between pages no longer pushes another out of the gallery, and a load reads the store once instead of once per page. A `next` that does not move forward now fails the load instead of quietly showing only page one.
- _(patch)_ Album summaries and join requests name the earlier Admin who made each invite link (madeBy).
- _(patch)_
  Put a Viewer's ask to add photos away on the Admin's drive, read it on the Viewer's phone, and let the Viewer ask again as a new ask.
