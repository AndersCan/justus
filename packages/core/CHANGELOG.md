# Changelog

## 0.5.0

<sub>2026-12-30</sub>

- _(minor)_
  Friend links between phones: a link with a secret that can be renewed makes two people friends without an album, and friends meet on a topic of their own, so an album invite reaches a friend you share no album with. No screen uses it yet.
- _(minor)_
  A computer shows a code that works once and for 15 minutes. A phone that has the code makes the computer one of its person's, can rename it and can shut it out. No screen uses it yet.
- _(minor)_
  A person's computer gets every album from their phone and saves all its photos. It keeps an album its person left or deleted for 30 days more. The phone knows how many photos and albums a computer still lacks. No screen shows it yet.
- _(minor)_
  [user]: Add your own computer in Settings › Your computers: scan the code it shows once, and it saves every album you're in.
- _(minor)_ [user]: Lost your phone? Your own computer gives your new phone your albums.
- _(minor)_
  A new phone gets the albums of a lost one back with a code that a computer shows, to look at first. After a day the computer is the new phone's, and a no of the old phone undoes it. No screen shows it yet.
- _(minor)_ [user]: A new phone that got your albums back can add photos to them again, also in other people's albums.
- _(minor)_
  [user]: Were you the Admin on a phone you lost? Your new phone shows the album, and makes a new one with the same people. Leaving an album you led on the lost phone says that you can't get it back. The others are told that nobody new can join. They keep the album as it was when your new phone replaced the lost one for them, a day after they heard of it, or sooner if you say yes on the old one. Photos you added on the lost phone that somebody had not heard of by then come to them after that yes.
- _(minor)_
  [user]: An album made with version 0.5.0 or older, or one that got a new Admin back then, can only be looked at now. All your photos and videos in it stay on your phone. To add more, start a new album with the same people.
  [user]: If your phone was off for so long that an old album went on without it, ask the Admin for a new link. You keep the photos you have.
- _(patch)_
  Types, calls and machines for albums that hold originals. An album can be made as one and keeps its kind on every phone, and takes photos as they were picked: they are shared byte for byte and streamed from the drive. A phone can clear its originals that another phone in the album confirms it has, and fetches them again when they are opened.
- _(patch)_
  [user]: Album invites from someone you blocked no longer show, also when they have a new phone.
  [user]: Settings shows which friends need your friend link before your album invites can reach them, as after a move to a new phone.
  [user]: Blocking someone who used your friend link turns that link off and makes a new one. Justus says so first.
  A friend's ID shows once both are friends: the one shown before Accept was made from the link and never matched.
  A friend link takes 100 people and says so when it is full. Accepting a link of somebody you blocked says that you blocked them.
  The phone leaves the topic of a friend link seven days after it was turned off. `off` in friend-links.json holds `{ secret, at }`; plain secrets are still read.
  The join page cuts the name in a link to 80 characters and leaves out hidden ones.
- _(patch)_
  [user]: Opening an invite link to an album you are already in opens the album.
  [user]: An invite link that was cut off says so, instead of opening Sharing without a word.
  [user]: The row of someone you just accepted no longer jumps.
  [user]: On a phone, a message such as "Invite link copied" no longer covers the sheet it is about.
  [user]: The invite sheet still says that the link is off, or ran out, after Justus was closed.
- _(patch)_
  [user]: Adding your computer no longer says it failed when this phone is only slow to answer. The same goes for getting your albums back on a new phone.
  [user]: Blocking someone also says that your friend link stops working when they used it on another of their phones.
  `friends.linkHolders` names each holder by every identity whose block ends the link.
- _(patch)_
  [user]: On a new phone in place of a lost one, or when the computer that took join requests is gone, Justus tells you to choose a computer for them.
  Somebody with a lost and a new phone becomes a Viewer on both, or can be tried again. A role read from the Admin's lists is saved.
- _(patch)_
  [user]: Your own computer can take join requests while your phone is off: turn it on in Settings › Your computers, on the computer.
- _(patch)_
  [user]: In albums from the first version of Justus, a screenshot or a very large photo from someone else shows its name in the grid. Tap it to open it.
  [user]: A GIF, AVIF or BMP, or a photo above 64 megapixels, that someone else added with the first version of Justus no longer opens.

  A PNG or WebP that is too large to open is refused when it is added to an Originals album. An invite taken back while the phone reads its albums does not show, and one sender holds at most 10 such invites. The test of the desktop commands stays off the public network.

- _(patch)_
  [user]: A damaged or harmful picture from someone in an album can no longer make Justus run out of memory.

  The size of every profile picture, grid picture, video poster and full copy from another person is read from the picture itself before it is shown, also of those kept by an earlier version. A PNG or WebP original above 64 megapixels, or a PNG above 32 with 16 bits for each colour, is kept and passed on, not opened. XMP with more than 100,000 attributes, end tags or comments is refused.

- _(patch)_
  [user]: Your albums, friends and blocked people stay when the phone runs out of battery or its storage gives an error while Justus saves. If what was saved is damaged, Justus uses its last good copy and tells you.

  Saved JSON files reach the disk before they replace the old one, and each keeps its last good copy as `<name>.last`. A damaged file moves to `<name>.damaged-<time>`. Reading a whole file writes a missing or older copy, and a copy that cannot be replaced is deleted. When `justus.json` stays unreadable its copy is used; without one the store opens nothing and writes nothing.

- _(patch)_
  Removes the developers' copy editor (`dev:copy`, `copy:pr`), the video switch that was always on, and exports nobody used. A hold ask is answered in one place. The phones stage an original as `.bin`; the backend tells the format from its bytes.
- _(patch)_
  [user]: In an Originals album, a phone that can't open iPhone photos shows them without HDR, or shows the small copy. The original isn't changed.
  Phones no longer make JPEGs for each other: each fetches the original and converts it for its own screen. The peer messages, `/made` files and the native HDR joining are gone.
- _(patch)_
  [user]: On a new phone you can share photos and videos you added on the lost one, from albums of smaller copies too. The sheet for a new album with the same people no longer sits too low. Somebody who was removed from an album is no longer offered to save or share the photos of others there, which always failed.
- _(patch)_
  [user]: When you decline somebody and close Justus while Undo still shows, your No is sent the next time it opens.
  [user]: When originals were cleared on your computer, your phone says how many it doesn't have, not that it has everything.
  [user]: A big album that is slow to read no longer holds up the others: its photos show as soon as they are read.
- _(patch)_
  [user]: The Admin can turn off saving and sharing of others' photos for one person, on the card of somebody who asks to join and on that person's page. Off holds on every phone and computer of that person, and their own photos can still be shared.
  [user]: On a phone, screenshots and recordings are blocked while an album or its photos are open, for a person with it off. A computer doesn't block screenshots.
  The new `isSharingOff` flag on a member or viewer entry in `/members.json` and `/viewers.json` (see docs/adr/0012-sharing-per-person.md): the backend refuses the copy, the page leaves out the buttons, and the phone apps block screenshots with `share.block_screenshots`.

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
