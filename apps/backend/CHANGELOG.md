# Changelog

## 0.5.0

<sub>2026-12-27</sub>

- _(minor)_ [user]: An album now shows how fast photos and videos arrive. With Download all on, it also counts how many are saved.
- _(minor)_
  [user]: Settings, under Advanced, can now show a photo and its album copy on top of each other, so you can see whether the copy looks different.
- _(minor)_ [user]: Pick one or more of your own photos and videos in an album and share them to other apps.
- _(patch)_
  [user]: Your profile picture is now locked while it travels, in a way built to resist future quantum computers. New pictures only show between phones that both have this update.
- _(patch)_
  [user]: When you ask to join an album, you choose what this phone gets: all of it, or small copies to save data. Videos over 100 MB and mobile data are each a switch.
  [user]: "Keep everything on this phone" in an album's menu is now "Download all", and it can leave out videos over 100 MB.
- _(patch)_ [user]: The album's name now shows while you wait to join.
- _(patch)_
  [user]: You now have an ID: six words that show friends it's really you. See yours in Settings, and check a friend's by tapping their name.
- _(patch)_
  [user]: Pick or share up to 200 photos and videos at once, instead of 50. Your phone's own photo picker may allow fewer.

  `MAX_PICK` is 200. On Android the picker opens with the phone's own limit when that is lower, since `PickMultipleVisualMedia` throws above it.

- _(patch)_
  The log says in plain words why two phones could not connect, with the router types, and no longer lists this phone as another one.
- _(patch)_ The connection log tags each try to reach a phone with a trace id, so its lines can be linked.
- _(patch)_ Log entries carry the trace id of the work they belong to, starting with each try to reach a phone.
- _(patch)_
  The log screen shows one entry for each try to reach a phone, in plain words, with the technical lines behind a tap or a button.
- _(patch)_
  New start argument `network=unmetered`, for a computer that is always on: the network counts as "not mobile data" until a page says otherwise, and the backend lists the albums kept in full by itself, so their photos arrive with no page open. Without the argument nothing changes.
- _(patch)_ [user]: Photos still show when an album's lists stopped coming partway.
- _(patch)_ [user]: Settings shows your home computer, and whether your phone can reach it.
- _(patch)_ [user]: Your name in Settings no longer waits for an album that answers slowly.

## 0.4.0

<sub>2026-12-25</sub>

- _(minor)_
  [user]: An album can keep everything on your phone. Turn it on in the album's More options, and every photo and video in it is saved, the ones already there and the new ones, over WiFi unless you allow mobile data.
- _(minor)_
  [user]: Videos can be longer than 10 minutes. Justus tells you when one is large. While you add one, it says whether the copy is HD or Full HD. To play a large one, a phone needs this version.
- _(patch)_
  A log line written after one that was cut off is no longer lost, and a saved line without a level no longer breaks the text output of `/__logs`.
- _(patch)_
  [user]: The app no longer fills your phone with old logs. It keeps the newest ones and those from the last crash, and Download gives you all of them.
- _(patch)_
  [user]: An album now opens after the Admin accepts you, also when you first asked with an old version of Justus. Update both phones.

  A phone's own drive written before there was an album key is made again under the same drive key, if it holds nothing but the phone's name. Other phones forget their copy of it.

- _(patch)_ [user]: A long name that ends in an emoji no longer shows a broken character at the end.
- _(patch)_ [user]: A new report is no longer dropped when you have sent many reports before and your phone's clock is behind.
- _(patch)_
  [user]: If your phone was full while an album was being updated, the album's new photos now reach you once there is space again.

  A phone asks to follow an album to its new key only after it saved that ask. Before, a failed save went unnoticed: the Admin's phone stopped offering the move, and after a restart the phone stayed on the old album.

- _(patch)_
  Leaving an album right after an earlier version's Admin handed it to this phone is refused, as for every Admin. Before, the leave could run before the phone had read that the album was its own, and nobody was the Admin any more.
- _(patch)_
  [user]: Deleting a photo someone else added no longer waits for ever when their phone is off.

  The Admin's delete looks through a member's photo list for at most 3 seconds, and then takes the list as the screen last had it.

- _(patch)_
  [user]: Your choices and the people you blocked are no longer wiped when the phone fails to read them for a moment.
  A blocked.json or device-prefs.json that stays unreadable or damaged is moved aside instead of overwritten.
- _(patch)_
  [user]: If you ask to come back to an album and Justus can't open it, the request stays in your list, and you can cancel it.

  An accepted ask that names a kept album with a removed notice is one the person made, not a move this phone follows.

- _(patch)_
  [user]: Adding a phone by its code works again for people you already share an album with: they're invited to the album. For anyone else, Justus says to send the invite link.

  `photos.enroll` lists nobody any more. It makes a Viewer of the album a Collaborator, sends the friend invite to a proven identity, and refuses any other code.

- _(patch)_
  [user]: If an invite link comes from a newer Justus than yours, Justus tells you to update as soon as you ask to join.

  Invite links carry the peer protocol of the phone that made them (`v`). An ask keeps it, and is marked `whoMustUpdate: "you"` while this phone's protocol is lower.

## 0.3.1

<sub>2026-12-25</sub>

- _(patch)_ A failed open of an own drive lets go of its index core, so a later open of the same drive does not wait forever.
- _(patch)_ A request the Admin accepted now says whether its album is on the way or cannot be opened on this phone.
- _(patch)_ A request that was accepted but could not join its album can be cancelled.
- _(patch)_ A request can be cancelled while its album is still opening; the album is then not added.

## 0.3.0

<sub>2026-12-25</sub>

- _(minor)_
  [user]: Friends and people in your albums can now see your profile picture. Pick it again: the old one isn't used.
  Your profile picture now shows to your friends and the people in your albums, and you can move and zoom it to fit. Pick it again after this update. The old one isn't used.

  Pictures go straight between two proven phones on an optional `justus/picture` channel. Nothing is written to an album drive, so the peer protocol stays 7 and a phone on 1.1.0 keeps syncing.

- _(minor)_ Tap a person in an album to see the name they joined with, if they use another one now.
- _(patch)_
  Justus no longer closes by itself after a long scroll past photos that had not arrived yet.

  A photo load that the page left while the photo was still being fetched kept its file open for good. Once the process may open no more files, the next photo's read error reached a response without an error listener and ended the process.

- _(patch)_
  When Justus closes by itself, Live logs in Settings now shows where in the app it went wrong. Nothing leaves your phone.

  An error nothing catches writes one line to the log file before the process ends: its kind, name, code and places in the code, never its message.

- _(patch)_
  [user]: One Add button picks photos and videos together.
  One button now picks photos and videos together, and one list shows how far they are.

  `media.pickMedia` replaces `media.pickMany` and the picker of `media.pickVideos`. Videos shared from another app are taken out of the inbox with `media.takeSharedVideos`. One pick holds 50 photos and videos together; the limit of 10 videos is gone.

- _(patch)_
  When Justus closed by itself, Live logs in Settings keeps showing where it went wrong, also after a long time of normal use.

  The last error that ended the app is kept apart from the 1000 newest lines, and a lookup names each peer once.

- _(patch)_
  Justus no longer runs out of memory when it opens after long use.

  At start the old log files are read one at a time, and only the newest 1000 lines stay in memory.

- _(patch)_
  [user]: Fixed faults that could make Justus close by itself.
  Justus no longer closes by itself when a connection to another phone ends at the wrong moment.

  Bare reports a rejection as uncaught although it has a handler when a connection closes in the same turn (#1629). A rejection is now logged and the app goes on; an uncaught exception still ends it.

- _(patch)_
  Download in Live logs now opens the share sheet on a phone and gives every log line Justus kept, not only the newest. Clear removes all of them. Nothing leaves your phone until you send it.

  The worklet writes one text file from all log files, and the phone's share sheet takes it from there.

- _(patch)_
  Retry connects again when Justus could not load your photos.

  After a refused login the transport stopped for good and Retry only sent the request again. Retry and Refresh now start the connection first, and a page that started without one loads again once it is back. The backend logs why it refused a login.

- _(patch)_ When somebody in your album changes their name, you now see the new name.

## 0.2.0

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
- _(patch)_ Fix untilTraced so a trace that cannot be serialized still reports the timeout assertion.
- _(patch)_ Add a per-phone block list: blocks.list, blocks.add and blocks.remove events backed by blocked.json.
- _(patch)_
  Album drives can write, read a range of, and copy a file without holding it in memory. A file left half written is cleared at once, or at the next start.
- _(patch)_
  Moving an album, following it and handing it over copy files a piece at a time instead of holding each in memory. A handover fetch stops only when nothing new arrives for 30 seconds, and no longer holds up other changes to the album.
- _(patch)_ After an album moves, a phone says it holds a photo only when the photo's bytes are there.
- _(patch)_
  After 64 MB or more of files are deleted from a phone, its storage is compacted once it has been idle for 30 seconds, so the disk space comes back.
- _(patch)_ [user]: Photos you add or delete while someone is being removed from an album now stay added or deleted.
- _(patch)_ [user]: Removing someone from an album no longer fills your phone when it fails or is cut short.
- _(patch)_ A video in an album plays straight from the encrypted drive, in the ranges the player asks for.
- _(patch)_
  [user]: After you remove someone from an album, it no longer keeps saying a photo is on your phone when it is not, even if your phone's storage was full at that moment.

  - backend: a "this phone has it" mark that could not be deleted, or whose photo could not be looked up, is checked again after 2 seconds, then at doubling waits of up to 5 minutes.

- _(patch)_ Test a Remove that fails at its last step, and clearing or fetching a drive file while it is being read.
- _(patch)_
  [user]: Removing someone from an album no longer loses photos when the phone is full or a photo could not be copied.

  A move is announced and its old drives cleared only after the state that names the new drives is saved; when a save fails, the clearing waits for the next one that works. The state is written to a temporary file first, so a failed write keeps the old one. An earlier Admin's drive that could not be copied is no longer cleared against itself at the next start. A Remove right after a killed one deletes the drives the killed one filled.

- _(patch)_ An album that already lost the last Admin's photos lists them again at the next start of the new Admin's phone.
- _(patch)_
  A video that lost its end or has a hole in it is refused as one that cannot be read. Before, the part that was left was added as if it were the whole video.
- _(patch)_
  [user]: Removing someone from an album no longer hangs when another person's phone is off.
  [user]: Photos now come through from a phone with a slow connection.

  A file is asked for 8 blocks at a time, so a slow holder's answer never looks like silence. Reading a small file and listing a person's photos now end in time when nobody has the missing part.

- _(patch)_
  A video that is already small enough is added as it is, also when the copy comes out a few kilobytes larger.

  A copied video may be larger than its source by the room its own index needs: 0.5% and 4 KiB. An encode may not be larger at all.

- _(patch)_
  Short videos of water, confetti and other busy scenes can be added too. Some of them were refused every time.
  The app and the backend now apply one limit to a finished video: the profile's rates over its length plus 10%, with five seconds to spare. A copy over it is made again at a lower rate, then with a smaller picture.
- _(patch)_
  A video upload that names no length is refused and cut off at the size limit, and a poster may have 512 KiB instead of 2 MiB.
- _(patch)_
  [user]: Removing someone from an album no longer hangs when their phone went off right after they joined.

  A Remove read the removed person's `/device.json` without a time limit. When that file had not arrived before their phone went off, the Remove never ended: the album stayed on its old key and every later change to its people waited behind it. The read now ends after 5 seconds.

- _(patch)_
  [user]: Removing someone no longer hangs in an album that got a new Admin while the first Admin's phone is off.

  A Remove copies the first Admin's photos to the album's new drives. When part of her photo list had not arrived before her phone went off, listing it waited without an end. The list now has the same 5-second limit for each next part as the photos, and then her own drive stays in the album as it does when a photo cannot be copied.

- _(patch)_
  A video you add in high quality stays in high quality when it was stopped and you press Retry.
  A cut MP4 is refused when it is picked, also when a box the reader does not know comes before its footage.
  The log names a failed video file step by its error code: the text could hold a path with the drive's key.
- _(patch)_
  [user]: When someone leaves an album and their phone goes off, you can still add and remove other people.

  Taking a person who left off the lists read their `/device.json` without a time limit while it held the album's lock. It now gives up after 5 seconds, as a Remove does. The same limit holds for the next Admin's name in a handover.

- _(patch)_ Split the old-drives e2e test into four files so CI runs them in parallel.
- _(patch)_ Cap logs.view responses to the framed header limit so long logs no longer drop the Logs page.
- _(patch)_
  [user]: Taking more than 30 seconds to choose photos or take one no longer makes adding them fail.

  The router and the Android and iOS apps wait 5 minutes for the pickers and the camera, as the page already did, instead of their own 30 seconds. The router waits 2 hours for shrinking a video.

- _(patch)_
  Picking videos may take an hour instead of 5 minutes, since a phone may have to download them first. A video that is interrupted while it shrinks is waited for a day instead of 2 hours (3 on Android), since the phone answers when the app is opened again.
  Tests on an emulator that a shared video plays in the app after it was shrunk, with sound, and that it can jump ahead.
- _(patch)_ [user]: Accept now lets in only the person you saw on the request, even if the request changes while you tap.
- _(patch)_
  An add waits for a Remove that is running or owed, and on a member's phone for the album's move it has heard of. It is refused when that does not finish.
- _(patch)_ An add that is waiting while its rights are removed or lowered now stops before writing anything.
- _(patch)_ [user]: An album move is now followed only when it comes from the album's current Admin.
- _(patch)_ [user]: Names from other phones can no longer hide or reorder letters.
- _(patch)_ [user]: A photo deleted from an album is now also cleared from the copies your phone keeps of other people's photos.
- _(patch)_ [user]: Photos are served to the web view only as pictures, and previews over 2 MB are no longer fetched.
- _(patch)_ [user]: Photos from your very first albums stay off the network until they are in their own protected place.
- _(patch)_
  [user]: When someone leaves an album, photos added after that are closed to them, as they already were after a Remove.
  [user]: If removing someone was interrupted, your phone now finishes it by itself.
  A leave signs the person out of the album, as a Remove does. Work owed after either survives a restart, is retried, and is done before anyone is let in. A removed or departed person's standing invitation is dropped.
- _(patch)_
  [user]: A photo that can't be prepared for sharing is now left out of the album.

  Refuse a still picture that arrives without its shareable copy, and drop the raw original when the copy fails on Android and iOS.

- _(patch)_ [user]: If your phone loses an album's key, it adds no photos to that album until it has the key again.
- _(patch)_
  [user]: When an album can't take photos because someone is being removed, Justus now says so.
  An invitation that ends while it is looked up or sent is not kept. A failed owed move gives its reason. Old copies are cleared in one pass over the index.
- _(patch)_ [user]: A join request for a key this album already knows under another person is no longer shown.
- _(patch)_ [user]: Your phone now trusts only the first identity another phone shows on a connection.
- _(patch)_
  [user]: When a photo can't be prepared for sharing, Justus now tells you it was left out.
  An Admin's phone clears a person's old drive only once their new one lists each photo and small copy, not as many.
  A `photos.add` always needs a prepared copy and its small copy; the in-band bytes path is gone. `PickManyResult` and the share inbox carry `skipped`.
- _(patch)_
  [user]: Someone you block after inviting them is no longer let into the album.
  [user]: An invite you send to a friend whose phone is off is now kept, even if you close Justus right away.
  An invite is saved as owed before it is sent, and one taken back while it is being sent stays taken back.
- _(patch)_
  A phone that saw the note of a new Admin before that Admin's lists arrived looks again on the album's next change, instead of only after a restart.
- _(patch)_
  A move is followed when it comes from the owner of the drive with the album's lists, also when the saved record still names an earlier Admin.
- _(patch)_
  [user]: An album stays with the Admin who made it. To hand things on, make a new album and invite the same people.

  [user]: If someone made you the Admin of their album, its old invite links end once. Share a new one from the album.

  Phones no longer start or take a handover. An album an earlier version handed over is still followed, and moves once to a new key at the new Admin's next start.

- _(patch)_
  [user]: Removing someone from an album now also takes them out when an older album lists them twice.
  A move after a Remove leaves out every drive a removed person had before the Remove. Someone removed while still on their way to the new drives loses their open invitations too.
- _(patch)_ The album key is sealed only to someone who is still in the album when their device file has been read.
- _(patch)_
  [user]: After you remove someone from an album, everyone who stays keeps getting new photos, also when the album was still sending one of them its key.

  Writing a person's key entry takes turns with the album's change of drives, so an entry with the older key never lands on top of the newer one.

- _(patch)_
  Playing someone's video no longer fills up a phone that is nearly out of space.
  A video from another phone is not fetched above the size limit for adding one, or when it would leave less than the spare space free. The check on the push about deleted photos covers `video` and `preview`.
- _(patch)_
  [user]: Someone you let in while a photo is still being saved to the album no longer stays on "waiting".

  The accepted answer is sent once the album key is written, also when that took longer than the wait for it.

- _(patch)_
  [user]: Remove now finishes also when the person's phone went off right after you let them in.

  A drive read with a time limit ends in time, also when another read of the same drive waits for a phone that is off.

- _(patch)_
  When your phone is too full to play someone's video, Justus now says so, and you can play it once you've made room.
  The video route answers 507 when there is no space, and the player stops trying until play is pressed.
- _(patch)_
  A video that takes more space than it says can no longer fill up your phone.
  A stored file whose entry gives another number of blocks than its size needs, or that has a block above 64 KB, is not fetched; a large block that arrives is deleted.
- _(patch)_
  A broken video from another phone no longer keeps loading and using data after you close it.
  A file from another phone with a block that is not full, other than its last one, is refused and its blocks are deleted. A read finds its place by the size of a full block and never goes past the end of the file.
- _(patch)_
  Playing another person's video no longer waits without end for the look at how much of it is already on the phone. When that look runs out of time, the phone asks for room for the whole video.
- _(patch)_
  A video from someone else no longer stops for lack of space while there is still enough for the rest of it.
  Once let in, a video may use half of the spare space. The headphone and lock screen buttons try again like play does, and a late 507 no longer stops a video that plays.
- _(patch)_
  Copying a video to another album stops at once when you tap Stop, and no longer holds up leaving, deleting or changing that album.
  A copy gives way twice to photos and people let in, then keeps its turn; Stop, Leave, Delete and Remove always get in. A copy that waits behind another can be stopped too.
- _(patch)_
  [user]: A photo now opens from another phone in the album when the phone that added it is away. Before, it sometimes never loaded.
  hypercore 11.40.5: a phone that learns a new length while another phone's own announcement arrives no longer keeps that length to itself.
- _(patch)_
  Phones prove their identity to each other on every connection, and the backend can refuse one album's drives to one peer without closing the connection.
- _(patch)_
  [user]: A photo that is larger than Justus shows no longer fills up your phone when you open it.

  A photo's size is read before any of it is fetched, and a copy to the cache that fails, or that nobody waits for any more, ends the fetch.

- _(patch)_ The drive store tells which drive a core belongs to, its index or its files, before that core opens onto a connection.
- _(patch)_
  After a Remove the app sends a new invite link instead of one from before it, which the removed person cannot ask through. The album's links carry an optional `beforeRemove` mark for this. An ask through a new link also arrives when the asker's clock is a little behind.
- _(patch)_
  [user]: If Justus closed while you were letting someone in, your phone now finishes it the next time you open it.
  [user]: A friend you invited to two albums now gets in when they tap Join, also just after your phone looked for their first answer.
  [user]: When a viewer asks to add photos, their ask now reaches you also when the connection dropped just then.
  After your phone's clock was wrong for a while, somebody you removed can still come back with a new invite link.
  One machine per person and album, `personInAlbum`, decides who gets an album's drives. Its state is saved with the album. An accept cut short is finished at the next start, and somebody who left hears from the Admin's signed note that it was seen. A drive that albums of two Admins list needs a yes from both. Somebody who leaves before any phone asked theirs for a drive is seen by the Admin too. A person removed on v0.6.0 while their phone was off hears of it: the Admin signs their note for the album's former keys as well. A member passes the news of a deleted album on also while it still owes the Admin word of its own. Looking at every answer on who gets what takes 2 ms instead of 1.3 s for 40 albums of 10 people. A phone tells each album at once whose drive a device file proves, without waiting for phones that do not answer. Somebody who comes back with another drive has their photos copied before the album goes on with it, so an app closed half-way starts the copy again. After a Remove the copy button makes a new link instead of handing out the last one made. A Remove that comes while somebody's photos are copied for their return counts, and their old accept ends. A phone that asked through two links goes on with the drive the lists name. The Remove of somebody known leaves everybody else's signed note alone. The leave of somebody whose drive nobody has named is signed at once when nobody else is unnamed, also when the app is closed in the middle; otherwise a name that comes later still keeps its person in. Lists of an earlier Remove that arrive late no longer keep somebody out who is back in.
- _(patch)_
  [user]: A phone that was off while somebody deleted photos no longer stops getting that person's new ones.

  Hypercore's `clear` also deletes the tree nodes over the cleared blocks, and a phone whose copy ended there got no proof for anything newer. The nodes stay now. A delete note that arrives while the app starts is read too.

- _(patch)_
  [user]: Removing someone from an album no longer changes anything for the people who stay, and the invite link keeps working.
- _(patch)_
  Someone removed from an album while their phone was off now hears it from any member's phone, also when the Admin's phone is off.
- _(patch)_
  An album's move to new drives no longer knows of a removed person: a Remove has not moved the album since the list of removed people. It still runs once for albums from before album keys and for albums an earlier Admin handed over.
- _(patch)_
  Photos of somebody blocked no longer show for a moment after the app starts.
  The block check knew whose drive it was only once that drive's own device file was read; the album's saved holder counts now too.
- _(patch)_
  Somebody removed who opened the album's old link first, and had deleted the album from their phone, can still ask through a new link. The first ask waited for an answer that never comes, and every link of an album shares one code, so the new one counted as asked already. Two links opened right after each other end with the ask of the second.
- _(patch)_
  [user]: An album no longer stops updating until you restart Justus when the connection dropped in the middle of a change.
  A read without a time limit that had begun in the newest version waited for ever when a newer one came and the connection went before the rest of it. It now looks again for a version that is here. A Remove did this to the removed person's phone nearly every time.
- _(patch)_
  [user]: Photos other people added no longer stay on your phone when an album was deleted while Justus was closed.
  An album put away at start-up goes before the other people's drives are opened, so those were not deleted, and the record of the album did not name them. They are now found on the disk by the album's own key.
- _(patch)_
  Three gaps in the rule on who gets an album's drives. An album this phone left or deleted keeps the names of the drives it had open there, so another album that lists one of them does not decide alone who gets it, also after a restart. Of the people the lists and notes name this phone keeps at most 2,000 per album, and reading long lists no longer blocks the app. Somebody is off an album only when both lists are the newest ones: a new Viewer kept being refused by a phone that had half of the change. Lists that are not the newest ones are read again every 5 seconds while a phone is connected, as nothing tells when the rest of them arrived.
- _(patch)_
  A read without a time limit gives up only when no phone is connected, or none has sent anything for 30 seconds. It gave up after a second, also while the data was coming slowly: a photo the Admin removed could then show again for a moment.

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
