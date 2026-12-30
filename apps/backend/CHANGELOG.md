# Changelog

## 0.6.0

<sub>2026-12-30</sub>

- _(minor)_
  Friend links between phones: a link with a secret that can be renewed makes two people friends without an album, and friends meet on a topic of their own, so an album invite reaches a friend you share no album with. No screen uses it yet.
- _(minor)_
  A person can have computers: their phone signs a list of them, each computer says whose it is, and a computer gets the albums its person gets. No screen uses it yet.
- _(minor)_
  A computer shows a code that works once and for 15 minutes. A phone that has the code makes the computer one of its person's, can rename it and can shut it out. No screen uses it yet.
- _(minor)_
  A person's computer gets every album from their phone and saves all its photos. It keeps an album its person left or deleted for 30 days more. The phone knows how many photos and albums a computer still lacks. No screen shows it yet.
- _(minor)_
  [user]: Add your own computer in Settings › Your computers: scan the code it shows once, and it saves every album you're in.
- _(minor)_
  A computer keeps the names of its person's friends, for when their phone is lost, and follows a new name of the person. No screen shows the friends yet.
- _(minor)_
  The rules for a new phone that takes the place of a lost one: a computer names it, the old phone can say no, and after a day of silence every device follows it. Nothing names a phone yet, so no screen shows it.
- _(minor)_
  Rules for a new phone: a new phone met in an album first, a computer that was off, and a phone that broke while it waited no longer cut off honest devices. No screen shows it yet.
- _(minor)_ [user]: Lost your phone? Your own computer gives your new phone your albums.
- _(minor)_
  A new phone gets the albums of a lost one back with a code that a computer shows, to look at first. After a day the computer is the new phone's, and a no of the old phone undoes it. No screen shows it yet.
- _(minor)_ [user]: A new phone that got your albums back can add photos to them again, also in other people's albums.
- _(minor)_ [user]: A viewer's report now reaches the Admin's list
- _(minor)_
  [user]: Were you the Admin on a phone you lost? Your new phone shows the album, and makes a new one with the same people. Leaving an album you led on the lost phone says that you can't get it back. The others are told that nobody new can join. They keep the album as it was when your new phone replaced the lost one for them, a day after they heard of it, or sooner if you say yes on the old one. Photos you added on the lost phone that somebody had not heard of by then come to them after that yes.
- _(minor)_
  [user]: An album made with version 0.5.0 or older, or one that got a new Admin back then, can only be looked at now. All your photos and videos in it stay on your phone. To add more, start a new album with the same people.
  [user]: If your phone was off for so long that an old album went on without it, ask the Admin for a new link. You keep the photos you have.
- _(patch)_
  Types, calls and machines for albums that hold originals. An album can be made as one and keeps its kind on every phone, and takes photos as they were picked: they are shared byte for byte and streamed from the drive. A phone can clear its originals that another phone in the album confirms it has, and fetches them again when they are opened.
- _(patch)_
  A block of somebody's new phone also covers their other phones and their computers, and a Remove also takes the place of a computer they took off their list before.
- _(patch)_
  [user]: A block now also ends what somebody asked for and every album invite you sent them. If you unblock them, they have to ask again, or you invite them again.
  [user]: Blocking someone while your album is changing over to a new Admin no longer takes them out of it.
- _(patch)_
  [user]: Someone you accepted and then blocked before they got into the album stays out. If you unblock them, you have to accept them again.
  [user]: Someone who left an album no longer gets new photos from a phone that was off when they left.
  [user]: Someone you blocked can't join your albums from a new phone.
- _(patch)_
  [user]: Someone who is already in your album no longer drops out of it when you block them while their phone is off or slow.
  [user]: Unblocking someone works at once, also while their phone is off.
  [user]: Justus now says so when it can't read your list of blocked people.
- _(patch)_
  A stolen computer stays on its person's list whatever it says, a shut-out holds however many there are, a removed person's computer stays out after they take it off their list, one person can fill less of a device, and Start over also deletes the keys of moves that did not finish.
- _(patch)_
  [user]: A new phone that waits for a yes from your old one shows your name in your albums, not a computer's.
  [user]: When Justus was closed on the computer whose code you scanned, your phone tells you to show a new code.
  [user]: Deleting a photo you added says when your own computer keeps it for 30 days.
  [user]: A phone that already has albums says at once that it can't get the albums of a lost one.
  [user]: Removing someone from an Originals album also warns about photos that may be only on their phone.
  [user]: On a computer without a screen, `justus status` and `justus pair` say what needs a screen and what to do.
  [user]: With a screen reader or a keyboard, you stay in a sheet when it goes to its next step.

  A computer counts the 30 days of files that are in no list by the days it looked, so a wrong clock ends none at once.

- _(patch)_
  [user]: Album invites from someone you blocked no longer show, also when they have a new phone.
  [user]: Settings shows which friends need your friend link before your album invites can reach them, as after a move to a new phone.
  [user]: Blocking someone who used your friend link turns that link off and makes a new one. Justus says so first.
  A friend's ID shows once both are friends: the one shown before Accept was made from the link and never matched.
  A friend link takes 100 people and says so when it is full. Accepting a link of somebody you blocked says that you blocked them.
  The phone leaves the topic of a friend link seven days after it was turned off. `off` in friend-links.json holds `{ secret, at }`; plain secrets are still read.
  The join page cuts the name in a link to 80 characters and leaves out hidden ones.
- _(patch)_
  An ask to clear originals names each photo's drive, so a phone with an old member list no longer confirms a copy on a drive that was replaced.
- _(patch)_
  [user]: Opening an invite link to an album you are already in opens the album.
  [user]: An invite link that was cut off says so, instead of opening Sharing without a word.
  [user]: The row of someone you just accepted no longer jumps.
  [user]: On a phone, a message such as "Invite link copied" no longer covers the sheet it is about.
  [user]: The invite sheet still says that the link is off, or ran out, after Justus was closed.
- _(patch)_
  [user]: Somebody you removed from an album and invite again now sees the invite, also while the old copy is still on their phone.
- _(patch)_
  [user]: After you're removed from an album, your albums and photos show at once again.
  [user]: After you're removed from an album, it shows only what your phone has in full, without a reload.
  [user]: Albums no longer show "0 photos" while your photos load.
  [user]: With large text, friends' names and the tabs above your photos are no longer cut.
  [user]: After you delete a photo, the message no longer says who has it. Undo is easier to tap.
- _(patch)_
  Leaving an Originals album also counts photos of others whose other phones were not seen for 30 days. A picked original is stored unless its very bytes are on this phone already. A computer counts the 30 days of deleted photos and albums by the days it looked, so a wrong clock ends none at once. A photo the Admin took out does not come back into the deleted photos after its 30 days. A deleted photo that could not be read in time is tried again before the album's bytes are cleared, and its file is on the disk before that.
- _(patch)_ [user]: After you're removed from an album, the photos your phone has don't go missing when you open Justus again.
- _(patch)_
  [user]: Adding your computer no longer says it failed when this phone is only slow to answer. The same goes for getting your albums back on a new phone.
  [user]: Blocking someone also says that your friend link stops working when they used it on another of their phones.
  `friends.linkHolders` names each holder by every identity whose block ends the link.
- _(patch)_
  Messages from a phone that has not proved whose it is wait as text on their connection, up to a limit for each connection and for all together. Over it, the connection is closed; the phone connects again and sends what it owes. The same answer sent twice before the proof counts once.
- _(patch)_
  [user]: After you're removed from an album, or while you're offline, every photo the album shows as saved on your phone now opens.

  A file is read by its newest entry on the phone when the way to it in the drive's index is not all there. A small file whose bytes are not on the phone reads as missing at once when no other phone may be asked. An invite heard once in an album no longer counts for a later one.

- _(patch)_ [user]: Deleted photos stay deleted, also in an album where thousands of photos were deleted.
- _(patch)_
  A new phone in a lost one's place: one peer that reconnects cannot keep it waiting, and a lost phone that helped an Admin stops helping. A Viewer's photos stay when a role change stopped halfway.
- _(patch)_
  When a computer names a new phone for a lost one, the phone signs first. The computer signs last and saves the naming before it sends it, so a phone that brings the code and never agrees keeps nothing it could use later. A phone that was named and did not hear so gets in with a new code. The backend's peer messages about a code changed (see BREAKING.md).
- _(patch)_
  [user]: On a new phone in place of a lost one, or when the computer that took join requests is gone, Justus tells you to choose a computer for them.
  Somebody with a lost and a new phone becomes a Viewer on both, or can be tried again. A role read from the Admin's lists is saved.
- _(patch)_
  Originals albums: repeated asks whether a phone holds photos no longer pile up timers and writes, and one person gets at most 600 of them an hour answered.
- _(patch)_
  [user]: Your own computer can take join requests while your phone is off: turn it on in Settings › Your computers, on the computer.
- _(patch)_
  [user]: Justus now says at once when it can't read your friends or computers, not only after the next change.
  [user]: Saving a deleted photo on your computer no longer skips it when another file has the same name and size.
  [user]: Start over on a computer leaves your own files alone, also when one has a name that Justus uses.
  Another user of a computer can no longer keep `justus status` from reaching a Justus whose folder cannot hold a socket.
- _(patch)_
  [user]: Photos of an album you just joined now also arrive from its other members when the Admin's phone went off before you had everything.

  An accepted ask no longer decides who gets the drives of the album it brought once that album is saved.

- _(patch)_
  [user]: In albums from the first version of Justus, a screenshot or a very large photo from someone else shows its name in the grid. Tap it to open it.
  [user]: A GIF, AVIF or BMP, or a photo above 64 megapixels, that someone else added with the first version of Justus no longer opens.

  A PNG or WebP that is too large to open is refused when it is added to an Originals album. An invite taken back while the phone reads its albums does not show, and one sender holds at most 10 such invites. The test of the desktop commands stays off the public network.

- _(patch)_
  [user]: A damaged or harmful picture from someone in an album can no longer make Justus run out of memory.

  The size of every profile picture, grid picture, video poster and full copy from another person is read from the picture itself before it is shown, also of those kept by an earlier version. A PNG or WebP original above 64 megapixels, or a PNG above 32 with 16 bits for each colour, is kept and passed on, not opened. XMP with more than 100,000 attributes, end tags or comments is refused.

- _(patch)_
  [user]: Someone you remove from an album no longer gets back in through an invite that was still being sent to them.
  [user]: Adding a removed person by their phone's code now tells you to send them an invite link. It said "Invited" before, and nothing showed on their phone.

  A Remove ends the friend invite that waits for that person's phone, and `photos.enroll` refuses the code of somebody removed from the album.

- _(patch)_
  [user]: You can still add photos to an album right after you open Justus, also when the album's list of people is slow to arrive.
- _(patch)_
  [user]: Your albums, friends and blocked people stay when the phone runs out of battery or its storage gives an error while Justus saves. If what was saved is damaged, Justus uses its last good copy and tells you.

  Saved JSON files reach the disk before they replace the old one, and each keeps its last good copy as `<name>.last`. A damaged file moves to `<name>.damaged-<time>`. Reading a whole file writes a missing or older copy, and a copy that cannot be replaced is deleted. When `justus.json` stays unreadable its copy is used; without one the store opens nothing and writes nothing.

- _(patch)_
  [user]: Someone who leaves an album stops getting its new photos, also when a slow connection holds up the news that they left.
- _(patch)_
  [user]: When somebody leaves an old album, nobody else is put out with them, and everybody who stays goes on getting new photos.

  An "out" owed because a drive that went could have been theirs waits after a leave while the lists name a drive nobody is known to hold. Once their own drive is named, their standing in the album comes back too.

- _(patch)_ [user]: Someone you block before they opened your album gets nothing of it, also when their phone is slow.
- _(patch)_
  [user]: With a computer of your own, Details no longer says that a photo is only on your phone.
  [user]: On a computer, Storage says "this computer".
  [user]: Somebody you blocked shows as Blocked under People, and in Settings only under Blocked people.
  [user]: "Is the new phone yours?" says in each button what happens when you tap it.
  [user]: Albums that come back to a new phone say "Photos may still come" until their photos arrive, not "0 photos".
  [user]: "Start over" now says that it deletes the albums, and from which phone or computer.
  [user]: A request whose invite link stopped working is no longer listed under "Waiting to join".
  [user]: Deleting a photo no longer promises that your computer has a copy.
- _(patch)_
  [user]: Your computer keeps a photo you deleted for 30 days also when it cannot read the photo at once: it clears nothing before the copy is made, and tries again later.
  [user]: A friend link is found also when an invite to an album comes before it in the text you paste, and the invite stays in the box for you to join after.
- _(patch)_
  Removes the developers' copy editor (`dev:copy`, `copy:pr`), the video switch that was always on, and exports nobody used. A hold ask is answered in one place. The phones stage an original as `.bin`; the backend tells the format from its bytes.
- _(patch)_
  When the phone cannot ask the others while it clears space, the round puts the notes back at once and takes the photos off the cleared list; it used to leave both for the next start. Answering a request, removing a person and clearing photos run as plain functions, and the unused album key machine, the `asked` standing and one of two "phone ready" events are gone.
- _(patch)_
  [user]: In an Originals album, a phone that can't open iPhone photos shows them without HDR, or shows the small copy. The original isn't changed.
  Phones no longer make JPEGs for each other: each fetches the original and converts it for its own screen. The peer messages, `/made` files and the native HDR joining are gone.
- _(patch)_
  [user]: A phone that was restarted no longer sometimes stays shown as away while it is connected.

  The other phone reads the restarted phone's new connection key again when a peer comes, if it had to read an older version of a small file before.

- _(patch)_
  [user]: New albums keep every photo exactly as it is. Pick "Smaller copies" when you make an album to share smaller photos, without where they were taken.
  [user]: Photos you share to Justus from another app can go into an Originals album, as they are.
  [user]: Sharing or saving a photo that has to come from another phone first shows that it is on its way, and you can cancel it.
  The switch for Originals albums is gone from Settings, with its saved choice. Albums that exist keep their kind.
- _(patch)_
  [user]: In an Originals album, everyone can now share and save the photos, exactly as they were taken, unless the Admin turns that off for them. Of videos, only the ones you added.
  [user]: Save puts photos in your phone's Photos, or in Downloads on a computer. A photo that isn't on your phone yet is fetched first.
  [user]: When some photos can't be shared or saved, Justus says how many and why, and they stay picked.
  [user]: Opening a photo that just arrived no longer says for a moment that no phone has it.
  A picked photo is known by its id and who added it. Cancel stops the photo being fetched and deletes the files made for the share.
- _(patch)_
  [user]: Someone you block before they opened your album stays without it, also when Justus closes at that moment.
  [user]: When Justus learns that a phone you let into an album belongs to somebody you blocked, that phone gets nothing from then on.
- _(patch)_ [user]: A very large album now fills up bit by bit on a slow connection, instead of staying almost empty.
- _(patch)_
  [user]: "Delete everything" on a computer that you removed deletes everything the next time you open Justus there, also when a phone connects first.
- _(patch)_
  Every drive has `heldByPeer`, `clearEveryVersion` and `deletedSince`: callers no longer ask whether they are there. Joining and leaving meeting topics, and keeping what a full disk refused, are each written once (`served-topics.ts`, `keep-when-full.ts`).
- _(patch)_
  [user]: On a new phone you can share photos and videos you added on the lost one, from albums of smaller copies too. The sheet for a new album with the same people no longer sits too low. Somebody who was removed from an album is no longer offered to save or share the photos of others there, which always failed.
- _(patch)_
  Make Collaborator and leaving are plain writes under the album's lock instead of a state machine. An open album, its peer ports, the held marks and the retry timers are each made in one place.
- _(patch)_
  [user]: "Delete everything" on a computer now also holds when your new phone removes that computer before you open Justus there again. Until then nobody can add the computer.
- _(patch)_
  [user]: A new phone that took the place of a lost one no longer stays "look only" in an album when the other phone is slow to check whose it is. Answers to requests are no longer lost for the same reason.
- _(patch)_
  [user]: A new phone that takes the place of a lost one no longer waits up to 12 minutes for its place in an album when the Admin's phone starts at the same moment.
  It looks for the Admin's phone itself, and a computer that serves the album does not end that look. The same goes for a waiting friend invite.
  When proof of who is connected comes late, everybody who tells news tries again, not only the news of devices. A stranger who never proves who they are is disconnected instead of filling memory. "Delete everything" on a computer also stands when an old phone's no took away who added it.
- _(patch)_
  [user]: An album that let you in but can't be opened is listed under "Couldn't join" instead of "Waiting to join".
  [user]: A big album on a slow phone shows its photos also when the first look takes a few seconds longer.
  [user]: When Justus couldn't check who has the photos of an album, it checks again by itself after a minute.
  [user]: One deleted photo your computer cannot read no longer keeps the other deleted photos from being kept.
- _(patch)_
  [user]: When you decline somebody and close Justus while Undo still shows, your No is sent the next time it opens.
  [user]: When originals were cleared on your computer, your phone says how many it doesn't have, not that it has everything.
  [user]: A big album that is slow to read no longer holds up the others: its photos show as soon as they are read.
- _(patch)_ [user]: Adding a photo just after another phone connects no longer fails when the album arrives a moment later.
- _(patch)_
  [user]: The Admin can turn off saving and sharing of others' photos for one person, on the card of somebody who asks to join and on that person's page. Off holds on every phone and computer of that person, and their own photos can still be shared.
  [user]: On a phone, screenshots and recordings are blocked while an album or its photos are open, for a person with it off. A computer doesn't block screenshots.
  The new `isSharingOff` flag on a member or viewer entry in `/members.json` and `/viewers.json` (see docs/adr/0012-sharing-per-person.md): the backend refuses the copy, the page leaves out the buttons, and the phone apps block screenshots with `share.block_screenshots`.
- _(patch)_ [user]: The note about someone's older Justus goes away as soon as they have updated.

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
