# Changelog

## 0.4.0

<sub>2026-12-27</sub>

- _(minor)_ [user]: An album now shows how fast photos and videos arrive. With Download all on, it also counts how many are saved.
- _(minor)_
  [user]: Settings, under Advanced, can now show a photo and its album copy on top of each other, so you can see whether the copy looks different.
- _(minor)_ [user]: Pick one or more of your own photos and videos in an album and share them to other apps.
- _(patch)_
  [user]: You now have an ID: six words that show friends it's really you. See yours in Settings, and check a friend's by tapping their name.
- _(patch)_
  [user]: Pick or share up to 200 photos and videos at once, instead of 50. Your phone's own photo picker may allow fewer.

  `MAX_PICK` is 200. On Android the picker opens with the phone's own limit when that is lower, since `PickMultipleVisualMedia` throws above it.

- _(patch)_ Log entries carry the trace id of the work they belong to, starting with each try to reach a phone.
- _(patch)_ [user]: Settings shows your home computer, and whether your phone can reach it.
- _(patch)_ [user]: Your name in Settings no longer waits for an album that answers slowly.

## 0.3.0

<sub>2026-12-25</sub>

- _(minor)_
  [user]: An album can keep everything on your phone. Turn it on in the album's More options, and every photo and video in it is saved, the ones already there and the new ones, over WiFi unless you allow mobile data.
- _(minor)_
  [user]: Videos can be longer than 10 minutes. Justus tells you when one is large. While you add one, it says whether the copy is HD or Full HD. To play a large one, a phone needs this version.
- _(patch)_
  Groundwork for Kid mode, not yet shown: its machine, the list of events that may leave the page while it is on, and `lock.confirm`, which asks for the phone's own unlock and changes nothing.
- _(patch)_
  [user]: If an invite link comes from a newer Justus than yours, Justus tells you to update as soon as you ask to join.

  Invite links carry the peer protocol of the phone that made them (`v`). An ask keeps it, and is marked `whoMustUpdate: "you"` while this phone's protocol is lower.

## 0.2.1

<sub>2026-12-25</sub>

- _(patch)_ A request the Admin accepted now says whether its album is on the way or cannot be opened on this phone.

## 0.2.0

<sub>2026-12-25</sub>

- _(minor)_
  [user]: One Add button picks photos and videos together.
  One button now picks photos and videos together, and one list shows how far they are.

  `media.pickMedia` replaces `media.pickMany` and the picker of `media.pickVideos`. Videos shared from another app are taken out of the inbox with `media.takeSharedVideos`. One pick holds 50 photos and videos together; the limit of 10 videos is gone.

- _(minor)_
  [user]: Friends and people in your albums can now see your profile picture. Pick it again: the old one isn't used.
  Your profile picture now shows to your friends and the people in your albums, and you can move and zoom it to fit. Pick it again after this update. The old one isn't used.

  Pictures go straight between two proven phones on an optional `justus/picture` channel. Nothing is written to an album drive, so the peer protocol stays 7 and a phone on 1.1.0 keeps syncing.

- _(minor)_ Tap a person in an album to see the name they joined with, if they use another one now.
- _(patch)_
  `media.pickMedia` opens one system picker with photos and videos on Android and iOS, and answers both kinds in picked order. The page does not call it yet.
- _(patch)_
  Download in Live logs now opens the share sheet on a phone and gives every log line Justus kept, not only the newest. Clear removes all of them. Nothing leaves your phone until you send it.

  The worklet writes one text file from all log files, and the phone's share sheet takes it from there.

## 0.1.0

<sub>2026-12-24</sub>

- _(minor)_
  Videos can be stored in an album: photos.addVideo, photos.cancelAddVideo and POST /photos/video check a finished MP4 and its poster and put them in the adder's drive.
- _(minor)_
  [user]: You can add videos of up to 10 minutes to an album. Your device makes them smaller first, and the others download a video only when they play it. Everyone in the album needs this update to keep getting new photos and videos.
  Peer protocol 7: albums can hold videos. Deleted photos sent to the web layer say when they were a video.
- _(minor)_
  [user]: You can share videos from your gallery to Justus, alone or together with photos, and choose the album they go into.
  [user]: When you share more than 50 photos and videos to Justus at once, it now says that only the first 50 were taken.
  Shared videos wait in the shared-photos inbox (`SharedBatch.videos`), and `media.pickVideos` takes them out by batch id, so they join the same add flow as picked videos. A shared video is copied by the same rule as a picked one: any size that fits in the free space. One that is too long is refused before it is copied. A shared video goes back to the inbox when the app is closed before it was added.
- _(minor)_
  [user]: You now check a person with six words, the same six everywhere. Update both phones first.
  `checkCode` gives six words, and the friend sheet shows the friend's and your own instead of four shared ones. `friends.words` returns `{ theirs, yours }`; `pairWords` is gone.
- _(minor)_
  [user]: Copy your own photos to another album: open a photo's or an album's ••• menu.
  New `photos.copyTo`. Only photos this phone added are copied, and only ones with a small copy.
- _(patch)_ Add a per-phone block list: blocks.list, blocks.add and blocks.remove events backed by blocked.json.
- _(patch)_
  Add the shared rules for videos: quality profiles, size and rate planning, an MP4 validator and the video record. Nothing uses them yet.
- _(patch)_ A photo record can carry a video: the grid shows its poster and length, and the viewer plays it after a press on play.
- _(patch)_ Video encoder port in core, and its implementation for browsers and the desktop app. Not used by any screen yet.
- _(patch)_
  Adding videos: the job that checks, shrinks and saves picked videos works in browsers and in the phone apps' page. Its rows show under Add photos in the album, on All and on Added by me, with a poster, Cancel, Retry and a High quality switch; a pick, drop or paste takes photos and videos together, and phones get an Add videos button. A phone copies a video that already fits, and encodes it once if the copy is refused. A video interrupted twice ends with a retry and the next one starts; videos wait until the photos of the same pick are added. After Justus was closed, the next start names every video that was not added, but none that landed or that another tab still adds.
- _(patch)_
  A video that lost its end or has a hole in it is refused as one that cannot be read. Before, the part that was left was added as if it were the whole video.
- _(patch)_
  A video that is already small enough is added as it is, also when the copy comes out a few kilobytes larger.

  A copied video may be larger than its source by the room its own index needs: 0.5% and 4 KiB. An encode may not be larger at all.

- _(patch)_
  Short videos of water, confetti and other busy scenes can be added too. Some of them were refused every time.
  The app and the backend now apply one limit to a finished video: the profile's rates over its length plus 10%, with five seconds to spare. A copy over it is made again at a lower rate, then with a smaller picture.
- _(patch)_
  Videos of confetti, water and other busy scenes stay sharper when Justus makes a smaller copy, and it takes fewer tries.
  A copy that is too large is made again by how far it was over: a lower rate while the encoder follows it, else a smaller picture at the same rate. The browser stops an encode once its file is over the limit. High falls back to the default when it cannot be better.
- _(patch)_
  A video upload that names no length is refused and cut off at the size limit, and a poster may have 512 KiB instead of 2 MiB.
- _(patch)_
  A video you add in high quality stays in high quality when it was stopped and you press Retry.
  A cut MP4 is refused when it is picked, also when a box the reader does not know comes before its footage.
  The log names a failed video file step by its error code: the text could hold a path with the drive's key.
- _(patch)_
  A video that is too long to add now says so right away on Android, also when the phone is nearly full.
  The page sends the longest length with `media.pickVideos`, and Android reads the length before it copies the file. An unknown length is copied and checked afterwards, as before.
- _(patch)_
  [user]: Taking more than 30 seconds to choose photos or take one no longer makes adding them fail.

  The router and the Android and iOS apps wait 5 minutes for the pickers and the camera, as the page already did, instead of their own 30 seconds. The router waits 2 hours for shrinking a video.

- _(patch)_
  Picking videos may take an hour instead of 5 minutes, since a phone may have to download them first. A video that is interrupted while it shrinks is waited for a day instead of 2 hours (3 on Android), since the phone answers when the app is opened again.
  Tests on an emulator that a shared video plays in the app after it was shrunk, with sound, and that it can jump ahead.
- _(patch)_ [user]: Accept now lets in only the person you saw on the request, even if the request changes while you tap.
- _(patch)_ [user]: Names from other phones can no longer hide or reorder letters.
- _(patch)_
  [user]: When a photo can't be prepared for sharing, Justus now tells you it was left out.
  An Admin's phone clears a person's old drive only once their new one lists each photo and small copy, not as many.
  A `photos.add` always needs a prepared copy and its small copy; the in-band bytes path is gone. `PickManyResult` and the share inbox carry `skipped`.
- _(patch)_
  [user]: An album stays with the Admin who made it. To hand things on, make a new album and invite the same people.

  [user]: If someone made you the Admin of their album, its old invite links end once. Share a new one from the album.

  Phones no longer start or take a handover. An album an earlier version handed over is still followed, and moves once to a new key at the new Admin's next start.

- _(patch)_
  A video that comes out too large in the browser is made again from the size its pieces add up to, not from what has reached the file, so it ends less far below the size that fits.
- _(patch)_
  Playing someone's video no longer fills up a phone that is nearly out of space.
  A video from another phone is not fetched above the size limit for adding one, or when it would leave less than the spare space free. The check on the push about deleted photos covers `video` and `preview`.
- _(patch)_
  Deleting a photo or changing who is in an album no longer says it failed when it was only waiting for a video to be added.
- _(patch)_
  Copying a video to another album stops at once when you tap Stop, and no longer holds up leaving, deleting or changing that album.
  A copy gives way twice to photos and people let in, then keeps its turn; Stop, Leave, Delete and Remove always get in. A copy that waits behind another can be stopped too.
- _(patch)_
  After a Remove the app sends a new invite link instead of one from before it, which the removed person cannot ask through. The album's links carry an optional `beforeRemove` mark for this. An ask through a new link also arrives when the asker's clock is a little behind.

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
