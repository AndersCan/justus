# Changelog

## 2.0.0

<sub>2026-12-30</sub>

- _(major)_
  [user]: Everyone in your albums needs this update before new photos arrive again.
  [user]: New albums share the original photos. You can pick Smaller copies instead, without where they were taken.
  [user]: Save or share photos others added to an Originals album. The Admin can turn this off for a person.
  [user]: Add friends in Settings, and invite them to your albums.
  [user]: Add your own computer to keep a copy of your albums. It can give them to a new phone if you lose yours.
- _(major)_
  You can make an album that keeps every photo exactly as it is.
  Settings now has Storage: see what Justus keeps on your phone, and clear originals that another phone has.
  When a full photo can't load, its small copy stays in view.
- _(minor)_
  Share and Delete are now one tap away when you open a photo. A video that is on your phone starts by itself without sound, and a speaker button turns the sound on.
- _(minor)_
  Become friends without an album: tap Add a friend in Settings, then let them scan the code or send them your friend link.
- _(minor)_
  Add your own computer in Settings › Your computers: scan the code it shows once, and it saves every album you're in.
- _(minor)_ Start over on a computer: it deletes everything Justus saved there, and you can add it again.
- _(minor)_ Your computer keeps the photos you delete for 30 days, and can save them to its Downloads folder.
- _(minor)_
  Your computer can save your albums without an open window, also one without a screen. You start it from a terminal.
- _(minor)_ Lost your phone? Your own computer gives your new phone your albums.
- _(minor)_ A new phone that got your albums back can add photos to them again, also in other people's albums.
- _(minor)_ A viewer's report now reaches the Admin's list
- _(minor)_
  Were you the Admin on a phone you lost? Your new phone shows the album, and makes a new one with the same people. Leaving an album you led on the lost phone says that you can't get it back. The others are told that nobody new can join. They keep the album as it was when your new phone replaced the lost one for them, a day after they heard of it, or sooner if you say yes on the old one. Photos you added on the lost phone that somebody had not heard of by then come to them after that yes.
- _(minor)_
  An album made with version 0.5.0 or older, or one that got a new Admin back then, can only be looked at now. All your photos and videos in it stay on your phone. To add more, start a new album with the same people.
  If your phone was off for so long that an old album went on without it, ask the Admin for a new link. You keep the photos you have.
- _(minor)_ App lock says it sometimes waits longer while you add photos
- _(minor)_
  The Admin can turn off saving and sharing of others' photos for one person, on the card of somebody who asks to join and on that person's page. Off holds on every phone and computer of that person, and their own photos can still be shared.
  On a phone, screenshots and recordings are blocked while an album or its photos are open, for a person with it off. A computer doesn't block screenshots.
  The new `isSharingOff` flag on a member or viewer entry in `/members.json` and `/viewers.json` (see docs/adr/0012-sharing-per-person.md): the backend refuses the copy, the page leaves out the buttons, and the phone apps block screenshots with `share.block_screenshots`.
- _(minor)_
  Cancel request is now at the start of the row, apart from OK, on the waiting, update and accepted sheets. It stays next to OK as the main button when the link names another album, and when joining failed.
- _(patch)_ An album you looked into only briefly no longer keeps saying its photos are new.
- _(patch)_
  Joining an album is worded more simply: you tap Join, and the Admin accepts you. The invite message asks your friend to tell you when they have tapped Join.
- _(patch)_
  Inviting someone is easier to follow: the sheet says what happens after you send the link, how long it is valid, and lists your active links with a button to turn each off.
- _(patch)_ You can invite people to your albums from Sharing.
- _(patch)_
  How long an invite link is valid is picked before it is sent. A sent link has no Change time any more: turn it off and send a new one.
- _(patch)_ On the invite sheet, how long the link is valid stands above Send invite link.
- _(patch)_ On newer Android phones, the keyboard no longer covers the field you are typing in.
- _(patch)_ When you name an album or a friend, the form now stays above the keyboard.
- _(patch)_ On the invite sheet, a tap on a time for the link goes back to the link; there is no extra Close to tap.
- _(patch)_ Approve the Originals and Storage texts; 12 of them reworded.
- _(patch)_ Your answer to "Is the new phone yours?" only counts for the phone you were asked about.
- _(patch)_
  A block now also ends what somebody asked for and every album invite you sent them. If you unblock them, they have to ask again, or you invite them again.
  Blocking someone while your album is changing over to a new Admin no longer takes them out of it.
- _(patch)_
  Someone you accepted and then blocked before they got into the album stays out. If you unblock them, you have to accept them again.
  Someone who left an album no longer gets new photos from a phone that was off when they left.
  Someone you blocked can't join your albums from a new phone.
- _(patch)_
  Someone who is already in your album no longer drops out of it when you block them while their phone is off or slow.
  Unblocking someone works at once, also while their phone is off.
  Justus now says so when it can't read your list of blocked people.
- _(patch)_
  Somebody you blocked through one of their phones now shows Unblock under their other phone too, and one tap unblocks them everywhere.
  If the invite link you opened Justus with was cut off, Justus now tells you so after the welcome.
  When you become the Admin of an album, it no longer says that you turned off a link somebody else turned off.
- _(patch)_
  Saving a deleted photo to Downloads again no longer replaces a copy you changed.
  On a computer, Justus only saves in an empty folder or its own, and leaves your other folders alone.
  On a Linux computer, saved photos go to the folder your desktop uses for downloads.
  On a computer without a screen, `justus pair` and `justus status` work when Justus saves to a USB disk.

  - The command socket moves to a private folder in /tmp when the storage folder cannot hold one; `status` tells a running Justus that does not answer from none.
  - `justus --version`, a wrong option named while Justus is closed, and `help` without a home folder.
  - `pair` names the folder to delete on a computer without a screen.
  - A PNG with 16 bits for each colour counts twice in the pixel limit for converting.
  - A damaged HEIC cannot keep an iPhone busy while its HDR numbers are read.
  - `promote-android` and `submit-ios` refuse a test build.

- _(patch)_
  A new phone that waits for a yes from your old one shows your name in your albums, not a computer's.
  When Justus was closed on the computer whose code you scanned, your phone tells you to show a new code.
  Deleting a photo you added says when your own computer keeps it for 30 days.
  A phone that already has albums says at once that it can't get the albums of a lost one.
  Removing someone from an Originals album also warns about photos that may be only on their phone.
  On a computer without a screen, `justus status` and `justus pair` say what needs a screen and what to do.
  With a screen reader or a keyboard, you stay in a sheet when it goes to its next step.

  A computer counts the 30 days of files that are in no list by the days it looked, so a wrong clock ends none at once.

- _(patch)_ Delete also works while another photo is still being deleted.
- _(patch)_
  Album invites from someone you blocked no longer show, also when they have a new phone.
  Settings shows which friends need your friend link before your album invites can reach them, as after a move to a new phone.
  Blocking someone who used your friend link turns that link off and makes a new one. Justus says so first.
  A friend's ID shows once both are friends: the one shown before Accept was made from the link and never matched.
  A friend link takes 100 people and says so when it is full. Accepting a link of somebody you blocked says that you blocked them.
  The phone leaves the topic of a friend link seven days after it was turned off. `off` in friend-links.json holds `{ secret, at }`; plain secrets are still read.
  The join page cuts the name in a link to 80 characters and leaves out hidden ones.
- _(patch)_
  Adding your own computer asks for your phone's screen lock first.
  Friends and your own devices: a slow read at the start no longer undoes a change to the friends list, a wait that couldn't be stopped is said, a refused code is said after its sheet was closed, a code goes when its time is over, a second tap no longer answers about the next new phone, a replaced phone shows no sheet or photo over its page, and the bar for clearing space goes when the backend started again.
- _(patch)_
  An invite to a new album from somebody in one of your albums is no longer lost when your app has only just started.
- _(patch)_
  Joining a friend's album while their phone is off now says whom it waits for, and you can cancel it.
  The question before you block somebody now says that they stay in the albums you share.
  Opening the friend link of somebody who is your friend already now says so.
- _(patch)_
  Opening an invite link to an album you are already in opens the album.
  An invite link that was cut off says so, instead of opening Sharing without a word.
  The row of someone you just accepted no longer jumps.
  On a phone, a message such as "Invite link copied" no longer covers the sheet it is about.
  The invite sheet still says that the link is off, or ran out, after Justus was closed.
- _(patch)_
  Somebody you removed from an album and invite again now sees the invite, also while the old copy is still on their phone.
- _(patch)_
  After you're removed from an album, your albums and photos show at once again.
  After you're removed from an album, it shows only what your phone has in full, without a reload.
  Albums no longer show "0 photos" while your photos load.
  With large text, friends' names and the tabs above your photos are no longer cut.
  After you delete a photo, the message no longer says who has it. Undo is easier to tap.
- _(patch)_ After you're removed from an album, the photos your phone has don't go missing when you open Justus again.
- _(patch)_
  Adding your computer no longer says it failed when this phone is only slow to answer. The same goes for getting your albums back on a new phone.
  Blocking someone also says that your friend link stops working when they used it on another of their phones.
  `friends.linkHolders` names each holder by every identity whose block ends the link.
- _(patch)_
  Messages from a phone that has not proved whose it is wait as text on their connection, up to a limit for each connection and for all together. Over it, the connection is closed; the phone connects again and sends what it owes. The same answer sent twice before the proof counts once.
- _(patch)_
  After you're removed from an album, or while you're offline, every photo the album shows as saved on your phone now opens.

  A file is read by its newest entry on the phone when the way to it in the drive's index is not all there. A small file whose bytes are not on the phone reads as missing at once when no other phone may be asked. An invite heard once in an album no longer counts for a later one.

- _(patch)_ Deleted photos stay deleted, also in an album where thousands of photos were deleted.
- _(patch)_
  On a new phone in place of a lost one, or when the computer that took join requests is gone, Justus tells you to choose a computer for them.
  Somebody with a lost and a new phone becomes a Viewer on both, or can be tried again. A role read from the Admin's lists is saved.
- _(patch)_
  Your own computer can take join requests while your phone is off: turn it on in Settings › Your computers, on the computer.
- _(patch)_
  Justus now says at once when it can't read your friends or computers, not only after the next change.
  Saving a deleted photo on your computer no longer skips it when another file has the same name and size.
  Start over on a computer leaves your own files alone, also when one has a name that Justus uses.
  Another user of a computer can no longer keep `justus status` from reaching a Justus whose folder cannot hold a socket.
- _(patch)_
  Menus stay on the screen when your phone uses larger text, and small links and tabs are easier to tap.
  Files that can't be added are no longer left out without a word, and Retry shows only where it can help.
  An Originals album says before you add that everyone here, now and later, gets the original photos, which can include where they were taken.
  After a delete, keyboard focus goes to the next photo. Muted text is darker in light mode. A computer names a deleted photo that has no small picture by its file.
- _(patch)_
  Photos of an album you just joined now also arrive from its other members when the Admin's phone went off before you had everything.

  An accepted ask no longer decides who gets the drives of the album it brought once that album is saved.

- _(patch)_
  In albums from the first version of Justus, a screenshot or a very large photo from someone else shows its name in the grid. Tap it to open it.
  A GIF, AVIF or BMP, or a photo above 64 megapixels, that someone else added with the first version of Justus no longer opens.

  A PNG or WebP that is too large to open is refused when it is added to an Originals album. An invite taken back while the phone reads its albums does not show, and one sender holds at most 10 such invites. The test of the desktop commands stays off the public network.

- _(patch)_
  A damaged or harmful picture from someone in an album can no longer make Justus run out of memory.

  The size of every profile picture, grid picture, video poster and full copy from another person is read from the picture itself before it is shown, also of those kept by an earlier version. A PNG or WebP original above 64 megapixels, or a PNG above 32 with 16 bits for each colour, is kept and passed on, not opened. XMP with more than 100,000 attributes, end tags or comments is refused.

- _(patch)_
  Someone you remove from an album no longer gets back in through an invite that was still being sent to them.
  Adding a removed person by their phone's code now tells you to send them an invite link. It said "Invited" before, and nothing showed on their phone.

  A Remove ends the friend invite that waits for that person's phone, and `photos.enroll` refuses the code of somebody removed from the album.

- _(patch)_
  You can close Reports while a report is still being handled, and a new report that comes in at that moment shows up right after.
- _(patch)_
  You can still add photos to an album right after you open Justus, also when the album's list of people is slow to arrive.
- _(patch)_
  Your albums, friends and blocked people stay when the phone runs out of battery or its storage gives an error while Justus saves. If what was saved is damaged, Justus uses its last good copy and tells you.

  Saved JSON files reach the disk before they replace the old one, and each keeps its last good copy as `<name>.last`. A damaged file moves to `<name>.damaged-<time>`. Reading a whole file writes a missing or older copy, and a copy that cannot be replaced is deleted. When `justus.json` stays unreadable its copy is used; without one the store opens nothing and writes nothing.

- _(patch)_
  Someone who leaves an album stops getting its new photos, also when a slow connection holds up the news that they left.
- _(patch)_
  When somebody leaves an old album, nobody else is put out with them, and everybody who stays goes on getting new photos.

  An "out" owed because a drive that went could have been theirs waits after a leave while the lists name a drive nobody is known to hold. Once their own drive is named, their standing in the album comes back too.

- _(patch)_ Someone you block before they opened your album gets nothing of it, also when their phone is slow.
- _(patch)_
  With a computer of your own, Details no longer says that a photo is only on your phone.
  On a computer, Storage says "this computer".
  Somebody you blocked shows as Blocked under People, and in Settings only under Blocked people.
  "Is the new phone yours?" says in each button what happens when you tap it.
  Albums that come back to a new phone say "Photos may still come" until their photos arrive, not "0 photos".
  "Start over" now says that it deletes the albums, and from which phone or computer.
  A request whose invite link stopped working is no longer listed under "Waiting to join".
  Deleting a photo no longer promises that your computer has a copy.
- _(patch)_
  Your computer keeps a photo you deleted for 30 days also when it cannot read the photo at once: it clears nothing before the copy is made, and tries again later.
  A friend link is found also when an invite to an album comes before it in the text you paste, and the invite stays in the box for you to join after.
- _(patch)_
  In an Originals album, Details of a photo says that it is the original, with its file type, size and whether it is HDR. The HDR note under each photo is gone.
- _(patch)_
  Removes the developers' copy editor (`dev:copy`, `copy:pr`), the video switch that was always on, and exports nobody used. A hold ask is answered in one place. The phones stage an original as `.bin`; the backend tells the format from its bytes.
- _(patch)_
  When the phone cannot ask the others while it clears space, the round puts the notes back at once and takes the photos off the cleared list; it used to leave both for the next start. Answering a request, removing a person and clearing photos run as plain functions, and the unused album key machine, the `asked` standing and one of two "phone ready" events are gone.
- _(patch)_
  The details of a photo say who has it once, in the list. Under the name of somebody who doesn't have it yet, you see if it is on its way or their phone isn't connected.

  Blocking, handling a report, reading or renewing a friend link, and the answer to one are each one state.

- _(patch)_
  Photos that arrive while you have an album open stop being marked New when you leave the album, also the ones you did not scroll to.
- _(patch)_
  When you are let into an album, a short message says so. It no longer stays under the title for a while.

  The join machine no longer has states for an album that opened.

- _(patch)_
  When you change the quality of a video while it is being added, it starts again in that quality, after any photos that are being added.

  The step "Starting again" is gone: the video goes back to the front of the queue and is checked again.

- _(patch)_
  After you accept someone, a short message says they are in, instead of a card that stays on the page.

  The requests machine no longer follows the album's member list.

- _(patch)_
  When you come back to Justus, an album says it is connecting again before it says nobody is connected or suggests WiFi, unless it already suggested WiFi. Both can come up to 15 seconds later than before.

  The WiFi hint and "Connecting to ..." are read from the presence clock instead of a machine with two timers of its own. Either can come up to 15 seconds later when the clock was running already. Both waits start again when the person comes back to the app or the device wakes. A hint that already shows stays until somebody is reached.

- _(patch)_ After you leave an album, a short message says so and goes away by itself. There is no line to dismiss any more.
- _(patch)_ Converting a photo without HDR passes over its HDR layer, which Android 16 cannot read in photos from iOS 18 and newer.
- _(patch)_
  In an Originals album, a phone that can't open iPhone photos shows them without HDR, or shows the small copy. The original isn't changed.
  Phones no longer make JPEGs for each other: each fetches the original and converts it for its own screen. The peer messages, `/made` files and the native HDR joining are gone.
- _(patch)_
  A phone that was restarted no longer sometimes stays shown as away while it is connected.

  The other phone reads the restarted phone's new connection key again when a peer comes, if it had to read an older version of a small file before.

- _(patch)_
  New albums keep every photo exactly as it is. Pick "Smaller copies" when you make an album to share smaller photos, without where they were taken.
  Photos you share to Justus from another app can go into an Originals album, as they are.
  Sharing or saving a photo that has to come from another phone first shows that it is on its way, and you can cancel it.
  The switch for Originals albums is gone from Settings, with its saved choice. Albums that exist keep their kind.
- _(patch)_
  In an Originals album, everyone can now share and save the photos, exactly as they were taken, unless the Admin turns that off for them. Of videos, only the ones you added.
  Save puts photos in your phone's Photos, or in Downloads on a computer. A photo that isn't on your phone yet is fetched first.
  When some photos can't be shared or saved, Justus says how many and why, and they stay picked.
  Opening a photo that just arrived no longer says for a moment that no phone has it.
  A picked photo is known by its id and who added it. Cancel stops the photo being fetched and deletes the files made for the share.
- _(patch)_ The album's Download all line now says what it saves while the setting is off.
- _(patch)_
  When you decline somebody and the page reloads while Undo still shows, your No is sent. They show again only if they ask again.
- _(patch)_
  Accepting a friend's invite now downloads photos the same way as joining by link: all of them, but not big videos, and not over mobile data.
- _(patch)_ The live log has its own page under Settings › Advanced, so it fills the screen and you can scroll through it.
- _(patch)_
  Someone you block before they opened your album stays without it, also when Justus closes at that moment.
  When Justus learns that a phone you let into an album belongs to somebody you blocked, that phone gets nothing from then on.
- _(patch)_ A very large album now fills up bit by bit on a slow connection, instead of staying almost empty.
- _(patch)_
  "Delete everything" on a computer that you removed deletes everything the next time you open Justus there, also when a phone connects first.
- _(patch)_
  An answer that couldn't be sent keeps its error, a request that wasn't accepted is no longer listed as waiting, and a friend link from somebody you blocked says so when you open it.
- _(patch)_
  Leaving an album you led on a lost phone now counts every photo that may be only on your new phone or your computer. That includes ones you haven't opened there yet, and your own are no longer called photos from others.
- _(patch)_
  On a new phone you can share photos and videos you added on the lost one, from albums of smaller copies too. The sheet for a new album with the same people no longer sits too low. Somebody who was removed from an album is no longer offered to save or share the photos of others there, which always failed.
- _(patch)_
  The live log has one filter, Show technical entries. It changes only what you see: Copy and Download include those entries either way.
- _(patch)_
  "Delete everything" on a computer now also holds when your new phone removes that computer before you open Justus there again. Until then nobody can add the computer.
- _(patch)_
  A new phone that took the place of a lost one no longer stays "look only" in an album when the other phone is slow to check whose it is. Answers to requests are no longer lost for the same reason.
- _(patch)_
  A new phone that takes the place of a lost one no longer waits up to 12 minutes for its place in an album when the Admin's phone starts at the same moment.
  It looks for the Admin's phone itself, and a computer that serves the album does not end that look. The same goes for a waiting friend invite.
  When proof of who is connected comes late, everybody who tells news tries again, not only the news of devices. A stranger who never proves who they are is disconnected instead of filling memory. "Delete everything" on a computer also stands when an old phone's no took away who added it.
- _(patch)_
  An album that let you in but can't be opened is listed under "Couldn't join" instead of "Waiting to join".
  A big album on a slow phone shows its photos also when the first look takes a few seconds longer.
  When Justus couldn't check who has the photos of an album, it checks again by itself after a minute.
  One deleted photo your computer cannot read no longer keeps the other deleted photos from being kept.
- _(patch)_
  When you decline somebody and close Justus while Undo still shows, your No is sent the next time it opens.
  When originals were cleared on your computer, your phone says how many it doesn't have, not that it has everything.
  A big album that is slow to read no longer holds up the others: its photos show as soon as they are read.
- _(patch)_ Adding a photo just after another phone connects no longer fails when the album arrives a moment later.
- _(patch)_ Stopping a video while it is made smaller no longer closes the app now and then.
- _(patch)_
  The top of the page keeps a small gap from the status bar, so the first card no longer touches it on phones with a notch.
- _(patch)_
  Clearer wording when you remove someone, when a computer may keep a deleted photo, and on the notices on a new phone.
- _(patch)_ A finished album shows its count, "27 of 27 saved", instead of "All saved"
- _(patch)_ A photo opened full screen shows fewer buttons: Details and Delete are now under the three dots.
- _(patch)_ A new phone says at once when an album cannot be left on it yet.
- _(patch)_ A photo's Details say Arriving… beside You only while a phone that has it is connected.
- _(patch)_ Asking again for an album now still says when this phone must update.
- _(patch)_
  While photos arrive, the speed shows in place of the new-photos line, and the new-photos line comes back when they are in.
- _(patch)_ Paste stays grey while someone waits for your answer to a join request.
- _(patch)_
  Settings keeps Remove apart from Change picture, and a failed album load no longer shows a banner once your name is known.
- _(patch)_ Photos in an album that was still loading are no longer marked New after you restart the app.
- _(patch)_
  An album's page is calmer: photos start higher, Add is the one filled button, and a notice that another phone needs an update is a quiet line.
- _(patch)_ Making an album takes less reading: pick Originals or Smaller copies, and one line says what your choice means.
- _(patch)_
  Before you add to an Originals album, Justus names what goes along with the photos: metadata such as location and date taken.
- _(patch)_
  A long album name gets the full width of the album's page, and the line about somebody's older Justus says what stops until it is updated.
- _(patch)_ The note about someone's older Justus goes away as soon as they have updated.
- _(patch)_ On iPhone, the page behind no longer shows between a form and the keyboard.

## 1.4.0

<sub>2026-12-27</sub>

- _(minor)_
  [user]: Share your own photos and videos from an album to other apps.
  [user]: Add up to 200 photos and videos at once.
  [user]: Your computer can take join requests while your phone is off.
- _(minor)_ An album now shows how fast photos and videos arrive. With Download all on, it also counts how many are saved.
- _(minor)_
  Settings, under Advanced, can now show a photo and its album copy on top of each other, so you can see whether the copy looks different.
- _(minor)_ Add more photos any time, even while others are still being added or downloaded. A Stop button ends an add.
- _(minor)_
  Pick or share up to 200 photos and videos at once, instead of 50. Your phone's own photo picker may allow fewer.

  `MAX_PICK` is 200. On Android the picker opens with the phone's own limit when that is lower, since `PickMultipleVisualMedia` throws above it.

- _(minor)_
  Your computer can take join requests while your phone is off. In your album, tap the computer under People and turn on "This is my computer".
- _(minor)_ Pick one or more of your own photos and videos in an album and share them to other apps.
- _(patch)_
  When your phone won't copy an invite link, the invite sheet now shows the link so you can select and copy it yourself.
- _(patch)_ An empty album you were removed from no longer shows a plus sign, since you can't add photos there.
- _(patch)_ Your phone code now stands first under Advanced on an album's People page, and one tap copies it.
- _(patch)_
  Your profile picture is now locked while it travels, in a way built to resist future quantum computers. New pictures only show between phones that both have this update.
- _(patch)_
  A photo that is only a small copy on your phone now says so when you open it, and whether the full photo is on its way.
- _(patch)_
  When you ask to join an album, you choose what this phone gets: all of it, or small copies to save data. Videos over 100 MB and mobile data are each a switch.
  "Keep everything on this phone" in an album's menu is now "Download all", and it can leave out videos over 100 MB.
- _(patch)_ The album's name now shows while you wait to join.
- _(patch)_ Buttons no longer flicker while photos arrive.
- _(patch)_
  You now have an ID: six words that show friends it's really you. See yours in Settings, and check a friend's by tapping their name.
- _(patch)_ The line that says you're now in an album goes away by itself.
- _(patch)_ The photo you pick for your profile picture no longer leaves a copy behind in the app's own storage.
- _(patch)_ When something fails, Justus says what, and Details has text you can copy to report it.
- _(patch)_
  The log says in plain words why two phones could not connect, with the router types, and no longer lists this phone as another one.
- _(patch)_ The connection log tags each try to reach a phone with a trace id, so its lines can be linked.
- _(patch)_ Log entries carry the trace id of the work they belong to, starting with each try to reach a phone.
- _(patch)_
  The log screen shows one entry for each try to reach a phone, in plain words, with the technical lines behind a tap or a button.
- _(patch)_ Photos still show when an album's lists stopped coming partway.
- _(patch)_ Someone you blocked after accepting them no longer gets into your album.
- _(patch)_ Settings shows your home computer, and whether your phone can reach it.
- _(patch)_ Your name in Settings no longer waits for an album that answers slowly.
- _(patch)_ Opening and closing a photo or video now moves one picture smoothly, instead of showing it twice on the way.
- _(patch)_ When you let someone in or remove someone while your home computer is out of reach, Justus says so.

## 1.3.0

<sub>2026-12-25</sub>

- _(minor)_
  [user]: Kid mode in Settings: a child can look, but not add, delete or send anything.
  [user]: Videos download when you play them. Now you can save a whole album ahead, to see it offline: turn it on in the album's menu.
  [user]: Videos can be longer than 10 minutes. A large one needs this version to play.
  [user]: From an invite link, you see the invite first.
  [user]: Your choices and blocked people are no longer lost when the phone fails to read them.
  [user]: Fixed: joining an album, deleting a photo and a slow start on iPhone.
- _(minor)_
  An album can keep everything on your phone. Turn it on in the album's More options, and every photo and video in it is saved, the ones already there and the new ones, over WiFi unless you allow mobile data.
- _(minor)_
  Videos can be longer than 10 minutes. Justus tells you when one is large. While you add one, it says whether the copy is HD or Full HD. To play a large one, a phone needs this version.
- _(patch)_
  The app no longer fills your phone with old logs. It keeps the newest ones and those from the last crash, and Download gives you all of them.
- _(patch)_
  An album now opens after the Admin accepts you, also when you first asked with an old version of Justus. Update both phones.

  A phone's own drive written before there was an album key is made again under the same drive key, if it holds nothing but the phone's name. Other phones forget their copy of it.

- _(patch)_ A long name that ends in an emoji no longer shows a broken character at the end.
- _(patch)_ A new report is no longer dropped when you have sent many reports before and your phone's clock is behind.
- _(patch)_
  When Justus opens without a connection twice in a row, your friends, blocks and settings now still load once the connection is back.
  A name starting with a letter that is two in capitals, such as "ß", keeps two initials.
- _(patch)_ Opening another album while reports are loading or being handled now shows that album's own reports.
- _(patch)_ Pulling past the first or last photo and flicking back no longer makes the photo jump ahead of your finger.
- _(patch)_
  An invite link you open before agreeing to the terms now waits until you agree, instead of asking on top of them.
- _(patch)_
  If your phone was full while an album was being updated, the album's new photos now reach you once there is space again.

  A phone asks to follow an album to its new key only after it saved that ask. Before, a failed save went unnoticed: the Admin's phone stopped offering the move, and after a restart the phone stayed on the old album.

- _(patch)_
  A tap on Accept or Decline always counts, also while the list of people asking to join is loading again.
  The Accept all buttons keep keyboard focus after their sheet closes.
- _(patch)_ A video that waits until your photos are added now says so, instead of "Waiting for the one before".
- _(patch)_
  Before you delete a photo or video, Justus now just says it will be deleted for everyone, without a line about each phone.
- _(patch)_
  The line that says who joined an album goes once you have opened that album, so your photos start higher up on your next visit.
- _(patch)_ When several people ask to join an album, no Accept button stands out more than the others.
- _(patch)_
  When you check who someone is, both sets of six words now say whose they are, and what to ask them is easier to read.
- _(patch)_
  On the invite sheet, how long a link works now sits with Make a new link, so it no longer looks like it changes the link you already have. The sheet also says when all your friends are already in the album or invited.
- _(patch)_
  When you come from an invite link, the invite is now first on the start screen, and you can still ask to join after Not now.
- _(patch)_
  Deleting a photo someone else added no longer waits for ever when their phone is off.

  The Admin's delete looks through a member's photo list for at most 3 seconds, and then takes the list as the screen last had it.

- _(patch)_
  Your choices and the people you blocked are no longer wiped when the phone fails to read them for a moment.
  A blocked.json or device-prefs.json that stays unreadable or damaged is moved aside instead of overwritten.
- _(patch)_ On iPhone, Justus no longer gets stuck when it takes a while to start.
- _(patch)_
  If you ask to come back to an album and Justus can't open it, the request stays in your list, and you can cancel it.

  An accepted ask that names a kept album with a removed notice is one the person made, not a move this phone follows.

- _(patch)_
  The join box shows one button: Ask to join for an invite link, else Paste. Pasting something else says at once that it is not an invite link.
- _(patch)_ The App lock text now fits every phone: you unlock Justus the way you unlock your phone.
- _(patch)_
  Groundwork for Kid mode, not yet shown: its machine, the list of events that may leave the page while it is on, and `lock.confirm`, which asks for the phone's own unlock and changes nothing.
- _(patch)_ Kid mode, a switch in Settings: a child can look at photos and videos, and can't add, delete or send anything.
- _(patch)_
  Adding a phone by its code works again for people you already share an album with: they're invited to the album. For anyone else, Justus says to send the invite link.

  `photos.enroll` lists nobody any more. It makes a Viewer of the album a Collaborator, sends the friend invite to a proven identity, and refuses any other code.

- _(patch)_ After someone accepts you, Justus says the album is on its way, or that it could not be opened and what to do.
- _(patch)_
  If an invite link comes from a newer Justus than yours, Justus tells you to update as soon as you ask to join.

  Invite links carry the peer protocol of the phone that made them (`v`). An ask keeps it, and is marked `whoMustUpdate: "you"` while this phone's protocol is lower.

## 1.2.2

<sub>2026-12-25</sub>

- _(patch)_
  [user]: The Add button is at the top of an album. Sort by is in its menu.
  [user]: Smoother: tabs slide, and photos follow your finger.
  [user]: Swipe a panel down to close it.
  [user]: Inviting to a new album shows the QR code right away.
  [user]: Photos added while Justus was closed always get their New label.
  [user]: You can cancel a request to join while the album is still loading.
  [user]: An album is one page now, with the people a tap away.
  [user]: People in your albums can see your profile picture.
- _(patch)_ Pages now slide left or right when you tap a tab at the bottom.
- _(patch)_ When you open an album, its cover now glides to its place among the photos, and the bottom menu stays in view.
- _(patch)_ In "Invite people", the button for inviting saved friends now says "Invite from friends list".

  The buttons for adding a friend to an album no longer show a gap where the name goes before you tick someone.

- _(patch)_ Swiping between photos in full screen is smoother: the photo keeps your finger's speed when you let go, and the next photo is there while you swipe.
- _(patch)_ An album shows its photos higher up the screen. Add is now at the top, and Sort by is in the album's menu.
- _(patch)_ Swipe a sheet down to close it.
- _(patch)_ When you open Justus from an invite link for the first time, the intro is one card shorter.
- _(patch)_ The intro now says that photos only arrive when you both have Justus open.
- _(patch)_ The invite sheet of a new album offers the QR code straight away.
- _(patch)_ The app and the join page read a packed invite link as well as the usual one. Nothing sends it yet.
- _(patch)_ Photos that arrive while the app is closed now say New, also when you closed it right after joining the album.

## 1.2.1

<sub>2026-12-25</sub>

- _(patch)_
  [user]: An album is one page now: its photos, with the people a tap away.
  [user]: One Add button picks photos and videos together.
  [user]: Friends and people in your albums can now see your profile picture. Pick it again: the old one isn't used.
  [user]: For Admins: everything about invite links is under Invite people.
  [user]: Sharing shows who asks to join. All your albums are under Photos.
  [user]: Photos and videos follow your finger as you swipe.
  [user]: Fixed faults that could close Justus by itself or keep you out until a restart.
  Most lines repeat 1.2.0, which was a test build only. New since then: the iPhone app gets its session back by itself (#1676).

## 1.2.0

<sub>2026-12-25</sub>

- _(minor)_
  [user]: Photos and videos follow your finger as you swipe.
  Photos and videos now follow your finger as you swipe, with the next one already beside them. Drag down to close. Who has a photo, when it was taken and its size are behind the new Details button, and one tap hides everything around a video too.
- _(minor)_
  [user]: One Add button picks photos and videos together.
  One button now picks photos and videos together, and one list shows how far they are.

  `media.pickMedia` replaces `media.pickMany` and the picker of `media.pickVideos`. Videos shared from another app are taken out of the inbox with `media.takeSharedVideos`. One pick holds 50 photos and videos together; the limit of 10 videos is gone.

- _(minor)_
  [user]: Friends and people in your albums can now see your profile picture. Pick it again: the old one isn't used.
  Your profile picture now shows to your friends and the people in your albums, and you can move and zoom it to fit. Pick it again after this update. The old one isn't used.

  Pictures go straight between two proven phones on an optional `justus/picture` channel. Nothing is written to an album drive, so the peer protocol stays 7 and a phone on 1.1.0 keeps syncing.

- _(minor)_
  Photos now lists archived albums under Albums, below the grid, with Restore. A new album opens the phone's photo picker once its page is open, and not when naming it failed.
- _(minor)_
  [user]: For Admins: Invite people has everything about invite links in one place.
  Everything about inviting is in one place: tap Invite people to send, copy or show a link, and to turn links off.
- _(minor)_
  Tap a person in an album to let them add photos and videos, check who they are, add them to friends, or remove them. Everything about one person is now in one place.
- _(minor)_
  [user]: An album is one page now: its photos, with the people a tap away.
  An album is one page now: its photos, with the people a tap away on top. Renaming, archiving, leaving and deleting an album are in the menu on that page.
- _(minor)_
  [user]: Sharing shows who asks to join your albums. All your albums are under Photos.
  Sharing now shows only what waits: who asks to join your albums, invites from friends, and the albums you asked to join. Your albums, making a new one and the archived ones are all under Photos.
- _(minor)_ Tap a person in an album to see the name they joined with, if they use another one now.
- _(patch)_ An album's photo page is tidier: inviting people is in one place, behind People.
- _(patch)_
  Tapping the line that says who has a video now always opens the list. It did nothing when you had hidden the buttons on a photo before it.
- _(patch)_
  Justus no longer closes by itself after a long scroll past photos that had not arrived yet.

  A photo load that the page left while the photo was still being fetched kept its file open for good. Once the process may open no more files, the next photo's read error reached a response without an error listener and ended the process.

- _(patch)_
  When Justus closes by itself, Live logs in Settings now shows where in the app it went wrong. Nothing leaves your phone.

  An error nothing catches writes one line to the log file before the process ends: its kind, name, code and places in the code, never its message.

- _(patch)_
  When Justus closed by itself, Live logs in Settings keeps showing where it went wrong, also after a long time of normal use.

  The last error that ended the app is kept apart from the 1000 newest lines, and a lookup names each peer once.

- _(patch)_ Pull down on Photos or Sharing to refresh. The Refresh button is gone from phones.
- _(patch)_
  Justus no longer runs out of memory when it opens after long use.

  At start the old log files are read one at a time, and only the newest 1000 lines stay in memory.

- _(patch)_
  Fewer words where you add photos and videos, look at their details and invite people. On an album's People page, sending the invite link is now the main button.

  An album with nobody else in it says "Only you" instead of "1 person", and the details of a photo only you have are one line without a list.

- _(patch)_
  [user]: Fixed faults that could make Justus close by itself.
  Justus no longer closes by itself when a connection to another phone ends at the wrong moment.

  Bare reports a rejection as uncaught although it has a handler when a connection closes in the same turn (#1629). A rejection is now logged and the app goes on; an uncaught exception still ends it.

- _(patch)_
  Download in Live logs now opens the share sheet on a phone and gives every log line Justus kept, not only the newest. Clear removes all of them. Nothing leaves your phone until you send it.

  The worklet writes one text file from all log files, and the phone's share sheet takes it from there.

- _(patch)_ The add button just says "Add" and shares a line with the sort.
- _(patch)_ The app's text now uses a new font, Figtree, shipped inside the app.
- _(patch)_
  Retry connects again when Justus could not load your photos.

  After a refused login the transport stopped for good and Retry only sent the request again. Retry and Refresh now start the connection first, and a page that started without one loads again once it is back. The backend logs why it refused a login.

- _(patch)_
  Photos opens on Albums. Open an album to add to it, with the way back at the top. Your photos start higher on the screen.
- _(patch)_ When somebody in your album changes their name, you now see the new name.
- _(patch)_ The main button has the same colour on every screen.
- _(patch)_
  The photo details no longer say "Only on your phone" while someone else has a copy, and a page that is not found now has a button back to your photos.
- _(patch)_ Block, Delete album and Leave album stand apart from the everyday choices, so they are harder to hit by mistake.

## 1.1.0

<sub>2026-12-24</sub>

- _(minor)_
  [user]: You can add videos of up to 10 minutes to an album. Your device makes them smaller first, and the others download a video only when they play it. Everyone in the album needs this update to keep getting new photos and videos.
  Peer protocol 7: albums can hold videos. Deleted photos sent to the web layer say when they were a video.
- _(minor)_
  You can share videos from your gallery to Justus, alone or together with photos, and choose the album they go into.
  When you share more than 50 photos and videos to Justus at once, it now says that only the first 50 were taken.
  Shared videos wait in the shared-photos inbox (`SharedBatch.videos`), and `media.pickVideos` takes them out by batch id, so they join the same add flow as picked videos. A shared video is copied by the same rule as a picked one: any size that fits in the free space. One that is too long is refused before it is copied. A shared video goes back to the inbox when the app is closed before it was added.
- _(minor)_
  [user]: You now check a person with six words, the same six everywhere. Update both phones first.
  `checkCode` gives six words, and the friend sheet shows the friend's and your own instead of four shared ones. `friends.words` returns `{ theirs, yours }`; `pairWords` is gone.
- _(minor)_
  Start a new album with the people of an album you are in: open the album's ••• menu and tap "New album with these people". You become its Admin.
- _(minor)_
  [user]: Copy your own photos to another album: open a photo's or an album's ••• menu.
  New `photos.copyTo`. Only photos this phone added are copied, and only ones with a small copy.
- _(patch)_
  Correction to the 0.6.0 notes: older albums switch over as soon as the Admin opens the updated app. Other phones must update too, or they stop syncing those albums.
- _(patch)_
  The two ways to let someone into an album now say plainly how they differ: looking only, or adding and removing their own photos.
- _(patch)_ Photos and join requests from people you have blocked are now hidden on this phone.
- _(patch)_ Before your first album, you agree to the terms once; Report and Block are explained there.
- _(patch)_ A report about a photo or person reaches the album Admin, who can read the list and dismiss it.
- _(patch)_
  You can block someone from their sheet in an album or from the friend list, confirm it, and unblock them later in Settings under Blocked people.
- _(patch)_ You can report a photo or a person in an album, and the Admin sees and acts on reports.
- _(patch)_ [user]: Photos can be pinched to zoom in full screen.
- _(patch)_
  When your phone needs a newer Justus before it can send your request to join an album, the app now says so, instead of saying it is waiting for an answer.
- _(patch)_ Pick, probe and shrink videos natively behind the media plugin; nothing in the app calls it yet.
- _(patch)_
  Justus now remembers your choices when you open it again: the terms you agreed to, your theme, photo order, grid size and profile picture.
- _(patch)_ When Justus is too old to sync, a button now takes you straight to the update in the store.
- _(patch)_ Photos you add or delete while someone is being removed from an album now stay added or deleted.
- _(patch)_ Removing someone from an album no longer fills your phone when it fails or is cut short.
- _(patch)_ The link to email support from the report screen now opens your mail app.
- _(patch)_ iOS: a link that opens a new window, such as Read the terms, opens in the browser instead of doing nothing.
- _(patch)_
  After you remove someone from an album, it no longer keeps saying a photo is on your phone when it is not, even if your phone's storage was full at that moment.

  - backend: a "this phone has it" mark that could not be deleted, or whose photo could not be looked up, is checked again after 2 seconds, then at doubling waits of up to 5 minutes.

- _(patch)_
  Removing someone from an album no longer loses photos when the phone is full or a photo could not be copied.

  A move is announced and its old drives cleared only after the state that names the new drives is saved; when a save fails, the clearing waits for the next one that works. The state is written to a temporary file first, so a failed write keeps the old one. An earlier Admin's drive that could not be copied is no longer cleared against itself at the next start. A Remove right after a killed one deletes the drives the killed one filled.

- _(patch)_
  A copied video no longer carries text stored inside its frames, and one with even a single hidden frame is encoded instead of copied.
- _(patch)_ Leaving or deleting an album now also frees the space other people's photos took on your phone.
- _(patch)_ An album that already lost the last Admin's photos lists them again at the next start of the new Admin's phone.
- _(patch)_
  Albums now count photos and videos apart, and the words around adding, watching and deleting name videos too.
  On a narrow phone or with large text, album names and album counts are no longer cut off or squeezed.
- _(patch)_
  A video that lost its end or has a hole in it is refused as one that cannot be read. Before, the part that was left was added as if it were the whole video.
- _(patch)_
  A video that stops loading says so and goes on by itself, and the viewer shows how large a video is.
  Very small videos can be added too, and a video that can't be added says more clearly why.
- _(patch)_
  Removing someone from an album no longer hangs when another person's phone is off.
  Photos now come through from a phone with a slow connection.

  A file is asked for 8 blocks at a time, so a slow holder's answer never looks like silence. Reading a small file and listing a person's photos now end in time when nobody has the missing part.

- _(patch)_
  A video that is already small enough is added as it is, also when the copy comes out a few kilobytes larger.

  A copied video may be larger than its source by the room its own index needs: 0.5% and 4 KiB. An encode may not be larger at all.

- _(patch)_ Back closes an open photo or video and leaves you in the album you were in.
- _(patch)_
  Short videos of water, confetti and other busy scenes can be added too. Some of them were refused every time.
  The app and the backend now apply one limit to a finished video: the profile's rates over its length plus 10%, with five seconds to spare. A copy over it is made again at a lower rate, then with a smaller picture.
- _(patch)_
  A wide video fills your phone when you turn it on its side.
  You can choose High quality for a video that is still waiting its turn.
  A double tap on Cancel no longer cancels the next video too.
- _(patch)_
  When the phone a video comes from goes away, Justus says so within seconds and names whose phone it is.
  A video you added says that it is only on your phone until someone else plays it.
  Before you play a video, you see how much data it uses.
  While you add videos, Justus says what happens if you leave before they are done.
  Deleting a video says what goes from which phone, and that your original stays.
- _(patch)_
  Videos of confetti, water and other busy scenes stay sharper when Justus makes a smaller copy, and it takes fewer tries.
  A copy that is too large is made again by how far it was over: a lower rate while the encoder follows it, else a smaller picture at the same rate. The browser stops an encode once its file is over the limit. High falls back to the default when it cannot be better.
- _(patch)_
  Removing someone from an album no longer hangs when their phone went off right after they joined.

  A Remove read the removed person's `/device.json` without a time limit. When that file had not arrived before their phone went off, the Remove never ended: the album stayed on its old key and every later change to its people waited behind it. The read now ends after 5 seconds.

- _(patch)_
  Removing someone no longer hangs in an album that got a new Admin while the first Admin's phone is off.

  A Remove copies the first Admin's photos to the album's new drives. When part of her photo list had not arrived before her phone went off, listing it waited without an end. The list now has the same 5-second limit for each next part as the photos, and then her own drive stays in the album as it does when a photo cannot be copied.

- _(patch)_
  A video you add in high quality stays in high quality when it was stopped and you press Retry.
  A cut MP4 is refused when it is picked, also when a box the reader does not know comes before its footage.
  The log names a failed video file step by its error code: the text could hold a path with the drive's key.
- _(patch)_ The High quality switch for a video now says that everyone who plays it also uses their data and storage.
- _(patch)_
  A video that is too long to add now says so right away on Android, also when the phone is nearly full.
  The page sends the longest length with `media.pickVideos`, and Android reads the length before it copies the file. An unknown length is copied and checked afterwards, as before.
- _(patch)_ Shorter, plainer words on every screen, and one name for each thing.
- _(patch)_
  When someone leaves an album and their phone goes off, you can still add and remove other people.

  Taking a person who left off the lists read their `/device.json` without a time limit while it held the album's lock. It now gives up after 5 seconds, as a Remove does. The same limit holds for the next Admin's name in a handover.

- _(patch)_
  Taking more than 30 seconds to choose photos or take one no longer makes adding them fail.

  The router and the Android and iOS apps wait 5 minutes for the pickers and the camera, as the page already did, instead of their own 30 seconds. The router waits 2 hours for shrinking a video.

- _(patch)_
  Picking videos may take an hour instead of 5 minutes, since a phone may have to download them first. A video that is interrupted while it shrinks is waited for a day instead of 2 hours (3 on Android), since the phone answers when the app is opened again.
  Tests on an emulator that a shared video plays in the app after it was shrunk, with sound, and that it can jump ahead.
- _(patch)_ Accept now lets in only the person you saw on the request, even if the request changes while you tap.
- _(patch)_
  An add waits for a Remove that is running or owed, and on a member's phone for the album's move it has heard of. It is refused when that does not finish.
- _(patch)_ An album move is now followed only when it comes from the album's current Admin.
- _(patch)_ Names from other phones can no longer hide or reorder letters.
- _(patch)_ A photo deleted from an album is now also cleared from the copies your phone keeps of other people's photos.
- _(patch)_ Photos are served to the web view only as pictures, and previews over 2 MB are no longer fetched.
- _(patch)_ Photos from your very first albums stay off the network until they are in their own protected place.
- _(patch)_
  When someone leaves an album, photos added after that are closed to them, as they already were after a Remove.
  If removing someone was interrupted, your phone now finishes it by itself.
  A leave signs the person out of the album, as a Remove does. Work owed after either survives a restart, is retried, and is done before anyone is let in. A removed or departed person's standing invitation is dropped.
- _(patch)_
  A photo that can't be prepared for sharing is now left out of the album.

  Refuse a still picture that arrives without its shareable copy, and drop the raw original when the copy fails on Android and iOS.

- _(patch)_ If your phone loses an album's key, it adds no photos to that album until it has the key again.
- _(patch)_
  When an album can't take photos because someone is being removed, Justus now says so.
  An invitation that ends while it is looked up or sent is not kept. A failed owed move gives its reason. Old copies are cleared in one pass over the index.
- _(patch)_ A join request for a key this album already knows under another person is no longer shown.
- _(patch)_ Your phone now trusts only the first identity another phone shows on a connection.
- _(patch)_
  When a photo can't be prepared for sharing, Justus now tells you it was left out.
  An Admin's phone clears a person's old drive only once their new one lists each photo and small copy, not as many.
  A `photos.add` always needs a prepared copy and its small copy; the in-band bytes path is gone. `PickManyResult` and the share inbox carry `skipped`.
- _(patch)_
  Someone you block after inviting them is no longer let into the album.
  An invite you send to a friend whose phone is off is now kept, even if you close Justus right away.
  An invite is saved as owed before it is sent, and one taken back while it is being sent stays taken back.
- _(patch)_
  A move is followed when it comes from the owner of the drive with the album's lists, also when the saved record still names an earlier Admin.
- _(patch)_
  An album stays with the Admin who made it. To hand things on, make a new album and invite the same people.

  If someone made you the Admin of their album, its old invite links end once. Share a new one from the album.

  Phones no longer start or take a handover. An album an earlier version handed over is still followed, and moves once to a new key at the new Admin's next start.

- _(patch)_
  An album you name right after opening Justus is now made. If one can't be made, Justus says so and keeps the name.
  `startAlbum` waits for the list of albums still being read, up to 10 s.
  After a failed create the list is read again, so an album the phone made late is taken instead of made twice. Cancel forgets the kept name.
- _(patch)_
  Leaving Justus while it shrinks a video no longer makes that video fail: it goes on where it was, or starts again. On iPhone, a video that gets stuck while shrinking now stops after two minutes.
- _(patch)_
  Removing someone from an album now also takes them out when an older album lists them twice.
  A move after a Remove leaves out every drive a removed person had before the Remove. Someone removed while still on their way to the new drives loses their open invitations too.
- _(patch)_ A share that could not be stored counts its videos apart from its photos in the message about it.
- _(patch)_ Closing a photo keeps the album where it was, also when photos landed while it was open.
- _(patch)_
  After you remove someone from an album, everyone who stays keeps getting new photos, also when the album was still sending one of them its key.

  Writing a person's key entry takes turns with the album's change of drives, so an entry with the older key never lands on top of the newer one.

- _(patch)_
  Playing someone's video no longer fills up a phone that is nearly out of space.
  A video from another phone is not fetched above the size limit for adding one, or when it would leave less than the spare space free. The check on the push about deleted photos covers `video` and `preview`.
- _(patch)_ While an album is being updated, Justus says so.
- _(patch)_
  Someone you let in while a photo is still being saved to the album no longer stays on "waiting".

  The accepted answer is sent once the album key is written, also when that took longer than the wait for it.

- _(patch)_
  Remove now finishes also when the person's phone went off right after you let them in.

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
  Deleting a photo or changing who is in an album no longer says it failed when it was only waiting for a video to be added.
- _(patch)_
  Copying a video to another album stops at once when you tap Stop, and no longer holds up leaving, deleting or changing that album.
  A copy gives way twice to photos and people let in, then keeps its turn; Stop, Leave, Delete and Remove always get in. A copy that waits behind another can be stopped too.
- _(patch)_
  A photo now opens from another phone in the album when the phone that added it is away. Before, it sometimes never loaded.
  hypercore 11.40.5: a phone that learns a new length while another phone's own announcement arrives no longer keeps that length to itself.
- _(patch)_ The iOS app no longer lists the microphone in its permissions: its camera takes photos only.
- _(patch)_
  Phones prove their identity to each other on every connection, and the backend can refuse one album's drives to one peer without closing the connection.
- _(patch)_
  A photo that is larger than Justus shows no longer fills up your phone when you open it.

  A photo's size is read before any of it is fetched, and a copy to the cache that fails, or that nobody waits for any more, ends the fetch.

- _(patch)_
  If Justus closed while you were letting someone in, your phone now finishes it the next time you open it.
  A friend you invited to two albums now gets in when they tap Join, also just after your phone looked for their first answer.
  When a viewer asks to add photos, their ask now reaches you also when the connection dropped just then.
  After your phone's clock was wrong for a while, somebody you removed can still come back with a new invite link.
  One machine per person and album, `personInAlbum`, decides who gets an album's drives. Its state is saved with the album. An accept cut short is finished at the next start, and somebody who left hears from the Admin's signed note that it was seen. A drive that albums of two Admins list needs a yes from both. Somebody who leaves before any phone asked theirs for a drive is seen by the Admin too. A person removed on v0.6.0 while their phone was off hears of it: the Admin signs their note for the album's former keys as well. A member passes the news of a deleted album on also while it still owes the Admin word of its own. Looking at every answer on who gets what takes 2 ms instead of 1.3 s for 40 albums of 10 people. A phone tells each album at once whose drive a device file proves, without waiting for phones that do not answer. Somebody who comes back with another drive has their photos copied before the album goes on with it, so an app closed half-way starts the copy again. After a Remove the copy button makes a new link instead of handing out the last one made. A Remove that comes while somebody's photos are copied for their return counts, and their old accept ends. A phone that asked through two links goes on with the drive the lists name. The Remove of somebody known leaves everybody else's signed note alone. The leave of somebody whose drive nobody has named is signed at once when nobody else is unnamed, also when the app is closed in the middle; otherwise a name that comes later still keeps its person in. Lists of an earlier Remove that arrive late no longer keep somebody out who is back in.
- _(patch)_
  A phone that was off while somebody deleted photos no longer stops getting that person's new ones.

  Hypercore's `clear` also deletes the tree nodes over the cleared blocks, and a phone whose copy ended there got no proof for anything newer. The nodes stay now. A delete note that arrives while the app starts is read too.

- _(patch)_
  Removing someone from an album no longer changes anything for the people who stay, and the invite link keeps working.
- _(patch)_
  Someone removed from an album while their phone was off now hears it from any member's phone, also when the Admin's phone is off.
- _(patch)_
  Photos of somebody blocked no longer show for a moment after the app starts.
  The block check knew whose drive it was only once that drive's own device file was read; the album's saved holder counts now too.
- _(patch)_
  An album no longer stops updating until you restart Justus when the connection dropped in the middle of a change.
  A read without a time limit that had begun in the newest version waited for ever when a newer one came and the connection went before the rest of it. It now looks again for a version that is here. A Remove did this to the removed person's phone nearly every time.
- _(patch)_
  Photos other people added no longer stay on your phone when an album was deleted while Justus was closed.
  An album put away at start-up goes before the other people's drives are opened, so those were not deleted, and the record of the album did not name them. They are now found on the disk by the album's own key.
- _(patch)_
  A read without a time limit gives up only when no phone is connected, or none has sent anything for 30 seconds. It gave up after a second, also while the data was coming slowly: a photo the Admin removed could then show again for a moment.

## 0.6.0

<sub>2026-12-15</sub>

- _(minor)_
  [user]: Photos in your albums are now locked with a key only the album's members hold, sent in a way built to resist future quantum computers. Older albums switch over once both phones are updated.
- _(patch)_
  Store screenshot capture numbers the large-screen shots in listing order, and the large-screen capture test has a plainer name.
- _(patch)_ [user]: Undo on a deleted photo now keeps it, even when you delete the same photo again right after.
- _(patch)_ [user]: Spaces you type into a button label while editing it are kept.

## 0.5.0

<sub>2026-12-12</sub>

- _(minor)_ A tapped photo grows from the grid into full screen, and shrinks back into its place when you close it.
- _(minor)_ After you delete a photo, you see "Removed from Ben's phone." once his phone has let go of it.
- _(minor)_ Each request to join an album says which of your invite links it came through.
- _(minor)_
  An album now says how many photos are still waiting for which friend's phone, and how many are on their way to yours.
- _(minor)_
  Previews of photos your friends add now arrive by themselves while you are both online, so the album fills in without you opening each photo.
- _(minor)_ [user]: The first Welcome card now says no server in the middle keeps a copy of your photos.
- _(minor)_
  Join screens show the album and person's name only once the person who invited you has answered; a name typed into a link is never shown.
- _(minor)_ An album page no longer says who gets your photos under Add photos, on the drop card or in an empty album.
- _(minor)_ After you're removed from an album, it shows only the photos already on your phone; the others no longer arrive.
- _(minor)_
  If an invite link names a different album than the one you asked to join, the waiting screen says so and makes Cancel request the main button.
- _(minor)_
  [user]: Justus now shows up when you share photos from another app. The photos wait in Justus until you can add them to an album.
- _(minor)_
  After a restart, your phone opens and shows your albums even when another phone's newest change never reached it.
- _(minor)_
  A friend's phone that has been away 3 days or more now reads as "last had it" with the day, so you are not told it still has your photo.
- _(minor)_
  A join request says when someone with the same name is already in the album, and people with the same name show when each was last connected.
- _(minor)_ A photo held by two people with the same name says how many phones have it.
- _(minor)_ Adding photos shows its progress on the add button and says when it is done, wherever you are in Justus.
- _(minor)_ [user]: An album says how many new photos are in it and who added them.
- _(minor)_ The delete dialog now says once that other phones stop showing the photo and drop their copy when they connect.
- _(minor)_ "Removed from Ben's phone." shows when his phone drops a deleted photo, however long he was away.
- _(minor)_ The Who has this photo sheet says that copies someone saved or sent outside Justus aren't on its list.
- _(minor)_ An album's Admin can leave it by handing it to someone who can add photos.
- _(minor)_ When you have taken over an album as its Admin, people you let in get in, even when the old Admin's phone is off
- _(minor)_
  While you hand an album on, the new Admin's row no longer offers Remove or Stop adding photos, and the hand-over confirm now says you can still stay Admin until they have the album; calling it off too late tells you they already have it.
- _(minor)_
  Album members whose phone is off now read "Phone off, last seen …" instead of just "last seen", and the connected count and delete words agree.
- _(minor)_
  A friend let in after you now shows you their photos once both phones are on, even if yours was off when they joined.
- _(minor)_
  A photo's line now says "Waiting for Ben's phone" while his phone is off, and his Photos count adds how many are waiting.
- _(minor)_ Who has a photo, and the note after you delete it, read the same wherever you open the photo from.
- _(minor)_ A join request says which link it came through, like "the 1-day link you made at 09:40".
- _(minor)_ The Who has this photo sheet says no server in the middle keeps a copy.
- _(minor)_
  A join request from someone you removed says so, like "You removed Ben on 12 Nov", and Accept all leaves them out.
- _(minor)_ Opening an album keeps its New marks until you leave it; scrolling Photos > All no longer clears them.
- _(minor)_ If a link you asked with has ended, you can ask again with another link that still works.
- _(minor)_ An album says who added its new photos: "3 new from Ada, 2 from Cy".
- _(minor)_ [user]: Justus no longer contacts Google while you use it.
- _(minor)_
  Your invite links are listed with when each ends; copy one again or end just that one, and make another link any time.
- _(minor)_
  With a screen reader, an open photo is a window named after the photo, the page behind it is out of reach, and closing it puts you back on that photo.
- _(minor)_ A Photos group with photos taken in an earlier month says how many, and a tap shows them by date taken.
- _(minor)_ Admins can hand an album to a member from that member's row on Invite & members.
- _(minor)_ With a screen reader, each toast is said once.
- _(minor)_
  Tap a person on an album's Invite & members to see four words; when they tap you on their phone, they see the same four, so you can tell it is really them.
- _(minor)_ Tap a friend in Settings to check it's really them: you both see the same four words.
- _(minor)_
  When several people ask to join, you can let them all in at once so they can add photos, not only to look.
  `requests` machine: `ACCEPT_ALL_AS_VIEWERS` is now `ACCEPT_ALL { folderId, requesterKeys, role }` and `ALL_ACCEPTED_AS_VIEWERS` is now `ALL_ACCEPTED { count, role }`.
- _(minor)_
  When you pick an album for new photos, each album now says how many phones they go to.
  An album's member count now stays right after the Admin removes someone or hands the album to someone else.
- _(minor)_ A friend's invite now shows who is already in the album, and Add a friend tells you they will see those names.
- _(minor)_ Removing a friend can also remove them from the albums you run: tick the box in the Remove dialog.
- _(minor)_ Your albums now names the phones that still have an album you deleted, until they connect and drop it.
- _(minor)_ Tap "Ben wants to join" on your album to open his request.
- _(minor)_ A friend's sheet lists the albums you share with them, and lets you add them to another album you run.
- _(minor)_ Decline a friend's invite to an album; the Admin sees you declined and can clear it.
- _(minor)_
  An album's Admin can put a Viewer's ask to add photos away with Not now, from the album page or the Viewer's row.
- _(patch)_ The dots on the welcome screen stop moving once they have met.
- _(patch)_ After you copy an invite link on an album, the line says when the link stops working.
- _(patch)_ A message from the page you left no longer covers the next page.
- _(patch)_
  Each person in an album's members list now has one plain line: "In · can add photos", "In · can only look", or "Hasn't joined yet" for a friend you invited.
- _(patch)_
  After you are removed from an album, each photo you kept says "On your phone", and "Who has this photo" no longer names people your phone can't hear from.
- _(patch)_ After you remove someone, a photo they had says they keep a copy, and so does Delete.
- _(patch)_ Photos that reached your phone since you last looked say New, and each album card says how many.
- _(patch)_ Justus opens on the album you looked at last.
- _(patch)_ The waiting screen shows the album and person's name as soon as their phone answers.
- _(patch)_ The removed album says no more photos will arrive.
- _(patch)_ Copy invite link now copies on the first tap, even right after the app reloads.
- _(patch)_
  Each person in an album's members list now reads one line, such as "Can add photos" or "Can only look", with a dot by the name that is filled when they are connected right now.
- _(patch)_ When the Admin lets you into an album, the album says you're now in it.
- _(patch)_ When you leave an album, Your albums says you left it until you dismiss the line.
- _(patch)_ When someone leaves an album you own, the album says "Ben left this album." until you dismiss it.
- _(patch)_ On a slow first start, the App lock offer after your name now waits for the phone instead of being skipped.
- _(patch)_
  When a friend's phone is in two of your shared albums and goes quiet, both albums now say when it last had the photo.
- _(patch)_ The "Who has this photo" sheet no longer tells a Viewer about removing people.
- _(patch)_ A Viewer's phone now says what another Viewer's phone has, the same as the Admin's.
- _(patch)_ Share photos to Justus from Google Photos or Files, tap an album, and they are added to it.
- _(patch)_ Photos you add together show in the order you picked them, first picked on top, on every phone.
- _(patch)_ An album's page now says which friends' phones still have a photo you deleted, until they connect and drop it.
- _(patch)_ Add photos from Photos > All or Added by me: pick them, then choose the album.
- _(patch)_
  A photo you delete now shows which friends' phones still have it, even when a friend deleted it from their own phone, until they connect and drop it.
- _(patch)_ Archive says it hides the album on this phone only; an archived album's page offers Restore.
- _(patch)_ An archived album's row opens its page, where waiting join requests can be answered without restoring it.
- _(patch)_
  A photo's holders line names whose phones have its preview, such as "On your phone. Preview on Ben's phone", and the Who has this photo sheet says what a preview is.
- _(patch)_
  Each member row on Invite & members says which of the album's photos that phone has, such as "1 full photo, 2 previews".
- _(patch)_
  Changing how long the invite link works right after tapping Copy or Send now changes the link you send, not just the picker.
- _(patch)_ A request to join an album you just took over shows up on your open album page without reloading.
- _(patch)_ A photo only on your phone says which friends it is on its way to, such as "On its way to Ben's phone".
- _(patch)_
  After you ask to join, the waiting screen says the one thing to do (keep Justus open) and why the inviter may ask for your three words.
- _(patch)_ When someone new joins an album, the album's page says so, even if your phone was off.
- _(patch)_
  When you remove someone from an album, the photos they never opened can't be fetched with the album's old keys, not even by a changed app.
- _(patch)_ When an album's Admin hands it on and leaves, the photos they added stay in it for everyone.
- _(patch)_
  An album's people list says who left and handed it on, and to whom. Leaving an album by handing it on now says your photos stay and that the new Admin's phone copies them first.
- _(patch)_ Inside an album, each photo shows a dot in the colour of the person who added it, the same colour as in Members.
- _(patch)_
  After the Admin removes someone, a phone that was off at the time moves to the album's new keys once it and the Admin's phone are both on, in either order.
- _(patch)_ When the album's Admin hands it to someone else, everyone else in the album reads who the new Admin is.
- _(patch)_
  When your phone starts while a friend's is already on, an accepted request, an album you handed on, or a note that you deleted an album now reaches them straight away.
- _(patch)_ After an album is handed on, a past Admin's photos no longer say they are on her phone.
- _(patch)_ If the person who invited you ends the link, your phone now says so and tells you to ask for a new one.
- _(patch)_ With a screen reader, a Members row says "Phone off" once, and Ben's phone going off is read out.
- _(patch)_ After you decline someone's request, the album page keeps saying who you declined after the notice goes away.
- _(patch)_ Before you leave an album, it says whose phones lose the photos you added and which ones no other phone has yet.
- _(patch)_ With a screen reader, a delete or Leave sheet says its text with the Keep button.
- _(patch)_ An album you handed on while your phone was off now leaves your phone when it is back on.
- _(patch)_ The Invite section says anyone with your link can ask to join, and nobody sees a photo until you accept them.
- _(patch)_
  Before the Admin removes someone, the Remove sheet says how many photos their phone keeps and whose phones lose the photos they added.
- _(patch)_ Asking again with a link the album's earlier Admin sent now reaches the new Admin.
- _(patch)_
  Asking to join right after the album was handed to a new Admin no longer stalls when the old Admin's phone is unreachable.
- _(patch)_
  With App lock on, the app switcher shows Justus's icon, never a photo, and follows the phone's screen lock at once.
  With App lock on, screenshots inside Justus are blank.
- _(patch)_ Photos added while a friend's phone was off now show as previewed on it soon after it is back.
- _(patch)_ A request made with an earlier Admin's link no longer stalls while that person's phone is off.
- _(patch)_ After one phone restarts, the other finds it again within seconds instead of minutes.
- _(patch)_ After an album is handed on twice, every photo from the earlier Admins still opens in full.
- _(patch)_ Tapping Leave album, Archive or Delete right after the album list refreshes now works instead of doing nothing.
- _(patch)_
  After the Admin removes someone, the toast says whether that person's phone learns it now or the next time it connects.
- _(patch)_ Help now says the album keeps a smaller copy of each photo, and your original stays on your phone.
- _(patch)_
  A phone with many photos shows all of them again, and new photos keep appearing, instead of the photo list going stale.

  `photos.list` answers in pages of at most 48 KB of photo JSON (`next` names where the next page starts), so a big list no longer goes over ekrooh's 64 KB invoke header and fails. The web joins the pages (#1002).

- _(patch)_ A Viewer can ask the album's Admin to let them add photos, and the Admin says yes from the album page.
- _(patch)_ Photos no longer says "No photos yet" while your albums are still loading.
- _(patch)_ Photos says who joined your albums, also when you can only look.
- _(patch)_
  After an album is handed to you, its invite links say who made each one, and a request names the link it came through the same way.
- _(patch)_
  An album no longer shows "No photos in this album yet" after your phone slept while many photos were added: your photos stay in view and the new ones follow.
  A drive whose photo list is not all on this phone keeps its last-read entries, fetches the rest of its file index and pushes once (new `Drive.fetchIndex` port call).
- _(patch)_ After the Admin stops you adding photos, you can ask to add them again, and the Admin sees your ask.
- _(patch)_ A new Collaborator can add photos as soon as the Admin accepts, without restarting Justus.
- _(patch)_ After an album has a new Admin, someone waiting to join reads the new Admin's name.
- _(patch)_ After your phone restarts, a friend whose phone is off still has the Friend mark in your albums.
- _(patch)_
  A join request says how to check it is really them (call or ask in person), and while you wait to join, the row says whose answer you wait for.
- _(patch)_ Under the Members list, Justus says what a preview is.
- _(patch)_
  An album you are alone in says what happens after you send the invite link, and an album with others says who is in.
- _(patch)_ After you decline someone, the album page says they can ask again and how to stop it.
- _(patch)_
  Invite link rows and join requests say the time each link was made, like "the 1-day link you made at 09:40", in your phone's 12 or 24-hour clock.
- _(patch)_ After an album is handed to you, its Members row says you have the photos in full, without opening each one.
- _(patch)_
  After you are let into an album, the “You're now in” line goes once you open a photo, and the button to ask for adding photos is grey.
- _(patch)_
  With a screen reader on, removing someone is announced once, not twice.
  With a screen reader on, you hear when you are removed from an album you have open.
- _(patch)_
  Someone you declined who asks again after you ended, turned off or replaced the link now reads that you didn't accept their request, not that it wasn't answered. The End link dialog says what people who ask with that link read.
- _(patch)_
  Each live invite link on Invite & members has its own Send, so you can send the same link to another friend.
  Closing the share menu no longer copies the invite link.
- _(patch)_
  Before you remove someone, the sheet says in short lines what their phone keeps, what leaves your album, and which phones drop their photos now or when they next connect.
- _(patch)_
  After you are removed from an album, Who has this photo says why only your phone is listed: on your own photo, that the Admin's phone no longer shows it there.
- _(patch)_
  After you decline someone, the album's Invite & members page says whom you declined and when, for 7 days, even after you close the app.
- _(patch)_ The backend can decline a friend's invite and keeps the declined list on the Admin's album; the button follows.
- _(patch)_
  When new photos arrive while you look at an album, the photo you are looking at stays where it is, also behind a photo you have open.
- _(patch)_ Once someone you just let in is out of the album, the album page stops saying they are in.
- _(patch)_
  The Delete album sheet says someone loses it now only when their phone is connected to yours right now, not when it dropped a few seconds ago.
- _(patch)_
  The new photos line and the photos coming line now sit together under the add button, so the button no longer moves while photos arrive.
- _(patch)_ Tapping Paste before you copy a link now shows the three steps for copying it, not a red error.
- _(patch)_ Join an album and the start screen now put Paste first, and say your friend sends the link in a message.
- _(patch)_ A Viewer whose ask to add photos was put away reads so, and can ask the Admin again.
- _(patch)_ A new album shows its empty text above the bottom tabs on small phones, and its invite buttons sit under it.
- _(patch)_ Members opens at the top of the page when you come to it from a scrolled album, so Leave album is in reach.
- _(patch)_
  Opening or pasting a link Justus cannot read while it is checking a join link no longer restarts that check: the screen stays as it is and the check keeps running.
- _(patch)_ When someone declines your request twice, the sheet now says so and only offers Close.
- _(patch)_
  The Android build lane fails when the release bundle lacks arm64-v8a native debug symbols or a non-empty R8 `mapping.txt`.
- _(patch)_ Album, invite and Help rows now share one look, and an invite is outlined instead of in a card.
- _(patch)_ Remove emulator and device walk checks from CI; device checks are a manual suite now (`.maestro/README.md`).
- _(patch)_ Welcome screen wording is clearer: the intro cards and the name prompt now read in plain words.
- _(patch)_ The name field in Settings no longer mixes your typed name with the saved one when the page opens.
- _(patch)_
  An ask you put away with Not now stays put away for the person who asked. Once the put-away list is full, Not now shows an error and the ask stays waiting.

  The put-away read has a 2 s timeout, and a put-away write that would pass the 64 KB read cap is refused instead of dropping the oldest asks.

- _(patch)_
  Screen readers announce the line that says you are no longer in an album as it appears.

  The empty-state card uses the design card class.

- _(patch)_
  The start screen fills only the button to press next, and the Remove sheet no longer names two phones with the same name the same way.
- _(patch)_
  A failed Accept no longer forgets that you said No to that person earlier.

  The asked-again mark is set only for a re-ask through the link that was declined.

- _(patch)_
  Asking again after a No through a link that ends sends that end again, and a link Justus could not read during a check no longer leaves an error on the ask screen.
- _(patch)_ Going back from Members to the album opens it where you left it.
- _(patch)_ If App lock cannot be turned on during setup, the message says you can turn it on later in Settings.
- _(patch)_ Paste with nothing copied shows how to copy a link also when you are already in that album.
- _(patch)_ When you are alone in an album, Copy invite link stays at the top while the photos load.
- _(patch)_
  The Asking to join card says in one short line to check the words match, and the waiting sheet says that Close keeps your request.
- _(patch)_
  The note after Copy invite link is shorter and says first when the link stops working; the link-time picker and the start screen's link box each say what they are for.
- _(patch)_
  Logs: media routes leave out the album-key-derived file name; the own-phone holder read logs holders.read; a hold dropped as unheld logs holding.skip why=unheld.
- _(patch)_
  Handing an album on waits until the new Admin's phone has caught up with every earlier Admin's photos, also those the leaving phone had not opened yet.
- _(patch)_
  Deleting a photo now offers Undo for a few seconds, as declining a join request does; the photo leaves the other phones only once that time is up.
- _(patch)_ The "is in" card goes once the album's member list no longer names the person, even if it never did.
- _(patch)_ On a small phone, a new album's Copy invite link button shows without scrolling again.
- _(patch)_ On a narrow phone, an album invite shows the album's name in full, with Join and Decline below it.
- _(patch)_ If a photo delete fails, you are told even when you started another delete after it.
- _(patch)_
  A photo you delete and then reload the page within its Undo window stays deleted: the delete is sent when the album shows again.
- _(patch)_
  While you wait to be let in, the dialog says your request has no time limit and is answered when you are both online.
- _(patch)_ After Copy invite link, the note says to paste the link in a chat with the people you want in.

## 0.4.0

<sub>2026-11-14</sub>

- _(minor)_ [user]: A photo someone deletes now leaves your phone's storage the next time Justus syncs it.
- _(minor)_
  [user]: New album no longer closes when you select the name and let go outside the box, and the dimmed background no longer blurs.
- _(minor)_
  [user]: Accept all, Add a friend and a friend's sheet no longer close when you select text and let go outside the box, and keyboard focus stays inside them.
- _(minor)_
  [user]: Ask to join and Who has this photo no longer close when you select text and let go outside the box, and keyboard focus stays inside them. Escape in Ask to join no longer closes the photo behind.
- _(minor)_ [user]: Copy invite link and Send invite link give a web link that opens a page with an Open in Justus button.
- _(minor)_ [user]: Opening an album grows its card into the page, and Back shrinks it into the card again.
- _(patch)_ [user]: Justus has new colours on every screen; the orange add button stays the same.
- _(patch)_ [user]: Add photos on an album's page is now orange, like the add button on your photos.
- _(patch)_
  [user]: When some photos you add were already in the album, the toast saying so stays up long enough to read, with Dismiss.
- _(patch)_ [user]: A photo the album's Admin deletes now also leaves the phone of the person who added it.
- _(patch)_ [user]: The delete message says the photo leaves other people's phones, and they see it was removed from theirs.
- _(patch)_ [user]: After Ask to join, the dialog says you're done; your three words are there only if the Admin asks.
- _(patch)_ [user]: After you copy an invite link, the message now tells you to open your messages app, paste the link and send it.
- _(patch)_ [user]: While you are the only one in an album, Send invite link and Copy link sit right under Add photos on its page.
- _(patch)_ [user]: When someone asks to join an album, its page says so under the title, with Review to answer.
- _(patch)_ [user]: Albums say what people can do ("can only look", "can add photos") instead of Admin, Viewer and Collaborator.
- _(patch)_
  [user]: When people ask to join an album, its page counts them, hides names that copy a friend's, and no longer says you are alone.
- _(patch)_ [user]: After you close Accept all, keyboard focus goes back to the Accept all button.
- _(patch)_ [user]: While you wait to join an album, Justus names the person who invited you instead of "the Admin".
- _(patch)_ [user]: Turning on App lock now waits for you to finish Face ID or your passcode instead of timing out after 30 seconds.
- _(patch)_
  [user]: Paste an invite link and tap Ask to join once: the request goes straight out, and a link that no longer works says so under the box.
- _(patch)_ [user]: A friend who has seen a photo but not opened it now reads "seen, not opened" instead of "has previews only".
- _(patch)_ [user]: Adding photos no longer pops up a message that repeats what is already on screen.
- _(patch)_
  [user]: After you accept someone, the screen takes you to their new place in the members list instead of showing a message.
- _(patch)_ [user]: A join request shows the person's three words in large type, and Decline is a button as easy to press as Accept.
- _(patch)_ [user]: After a decline, "Ask again" sends the same request again; no need to paste the link.
- _(patch)_
  [user]: Start sharing no longer shows an error under Create an album you did not tap; if albums fail to load, a banner says so with Retry.
- _(patch)_
  [user]: Each person's line in an album's members list now says plainly how many of the album's photos their phone has, for example "has all 3 photos" or "has 2 of 5 photos".
- _(patch)_
  [user]: A newly opened album says "Connecting to …" for its first 15 seconds with nobody online, instead of "Nobody connected right now".
- _(patch)_
  [user]: An album you have just joined now shows "1 connected now" as soon as the album's owner is online, instead of staying on "Nobody connected right now".
- _(patch)_ [user]: A photo now fills the screen. Tap it to see only the photo, tap again to bring the buttons back.
- _(patch)_ [user]: Swipe down on a photo to close it.
- _(patch)_ [user]: The "wants to join" message goes away when you open that album.
- _(patch)_ [user]: After you accept someone, the album says they are in, with a button to see the photos.
- _(patch)_
  [user]: After you open an album from Albums, "All albums" takes you back a step, so the Back button no longer reopens it.

## 0.3.0

<sub>2026-11-11</sub>

- _(minor)_ [user]: Send invite link opens your phone's share menu.
- _(minor)_ [user]: Accept all now shows who it will let in, with their three words, and nobody gets in until you tap Accept.
- _(minor)_ [user]: When a friend deletes a photo, your note now says whether it was on your phone.
- _(minor)_ [user]: An invite link you copy after removing someone now ends at its own time, not the old link's.
- _(minor)_ [user]: After you remove someone, a message says the links you sent stopped working and lets you copy a new one.
- _(minor)_
  [user]: After you make an album, Add photos is right there on its page; pick photos and the album opens with them arriving.
- _(minor)_
  [user]: Tapping Decline on a join request now shows Undo for a few seconds, and nothing is sent to the person until it closes. The person you decline is told they can ask again.
- _(patch)_ [user]: Play release notes now list only what changed for you.
- _(patch)_ [user]: Photos from your first album no longer open for people who only have your invite link.
- _(patch)_ [user]: The app is a smaller download.
- _(patch)_ [user]: A photo the others have not opened yet now says "On its way to the people you let in".
- _(patch)_ [user]: Declining a join request now says who you declined.
- _(patch)_ [user]: Deleting a photo now says so, and who sees it's gone now and who when they connect.
- _(patch)_
  [user]: If your Justus is older than your friend's, your waiting request now says "Update Justus to join" and that it goes through once both phones match.
- _(patch)_
  [user]: The delete question now says the photo leaves the album for everyone and that Justus cannot erase copies already on other phones; the message after deleting says who sees it's gone now and who when they connect.
- _(patch)_ The phone notices photos that someone else deleted from a shared album and tells the screen.
- _(patch)_
  [user]: When someone deletes a photo in a shared album, everyone with Justus open is told which photo, in which album, and by whom when Justus can tell.
- _(patch)_
  [user]: "Who has this photo" now says which phones a friend who is still waiting can get the photo from, like "Can still get it from Ada and Ben".
- _(patch)_
  [user]: Opening an invite link that was turned off now tells you it no longer works, instead of asking you to join again.
- _(patch)_
  [user]: The delete question now says a friend's phone stops showing the photo, and that Justus can't erase the copy already stored there.
- _(patch)_
  [user]: When someone you declined asks again from the same phone, their request now says "Declined earlier", and Accept all leaves them out.
- _(patch)_ [user]: When someone deletes a photo from a shared album, your message now says it no longer shows on your phone.
- _(patch)_
  [user]: When two or more people ask to join with your invite link, Asking to join now says how many, so you can decline anyone you don't know.
- _(patch)_
  [user]: An album you were removed from now says why it is empty and that you need a new invite link from the Admin to rejoin.
  [user]: Opening the old invite link of an album you were removed from now says it no longer works, instead of jumping to the empty album.
- _(patch)_
  [user]: When the Admin accepts you again after removing you, the album you kept becomes the live album instead of showing up twice.
- _(patch)_
  [user]: Who has this photo now shows each person in the colour and initials they have on Members, and your own row in yours. Members avatars may change colour once to match the dots in the album header.
- _(patch)_ [user]: Each person in an album keeps one colour, the same on every phone.
- _(patch)_ [user]: A person who left an album shows without a colour, so their colour never looks like someone else's.
- _(patch)_ [user]: Someone keeps their colour in an album when another person is removed.
- _(patch)_ [user]: People's colours no longer look like the green and amber that show connection status.
- _(patch)_
  [user]: People's colours are now blues, violets and magenta, so none looks like a connection status (green, amber or red).
- _(patch)_
  [user]: "Who has this photo", the delete question and the message after a delete now all say who has the full photo and who doesn't.
- _(patch)_ [user]: After someone is removed from an album, each photo shows once instead of twice.
- _(patch)_
  [user]: When someone deletes a photo you only saw as a preview, the message now says only a preview had reached your phone.
- _(patch)_
  [user]: When a link you asked through stops working, the message now says why (turned off, replaced, album deleted or expired), and Close removes the request from your start screen.
- _(patch)_ [user]: On a join request, Accept as Viewer is now the main button, and Accept all is a link under the requests.
- _(patch)_
  [user]: "Who has this photo", the delete question and the message after a delete now say who only has a preview of a photo.
- _(patch)_
  [user]: When you remove someone, requests made with your old invite link leave your list, and the people who asked are told you replaced the link.
- _(patch)_
  [user]: Pasting an invite link that its owner already turned off now tells you so right away ("Checking …'s link…", then "… turned off this link."), instead of asking you to join first.
  [user]: "Your request wasn't answered." no longer shows when you closed that request or never asked.
- _(patch)_
  [user]: While you wait to join an album, the dialog says what your three words are for and shows them on their own line. The album owner's request card calls them three words too.
- _(patch)_
  [user]: When you have pasted an invite link, Continue is now the big button. On an album's invite card, Copy invite link is the big button and says to paste it into a chat after you copy.
- _(patch)_
  [user]: Deleting a photo now says plainly that a friend with only a small preview keeps that preview, which stops showing.
- _(patch)_
  [user]: The members list no longer says "Has 1 of 3 photos". It says whether each friend has every photo in full, some of them, or none yet, and your own row stays quiet.
- _(patch)_
  [user]: After you create an album, Add photos is the only coloured button on its page, and screen readers start on the album's name. Copy invite link and Send invite link are plain.
- _(patch)_ [user]: The close button on a photo no longer sits over the clock and battery at the top of the screen.
- _(patch)_
  [user]: On a slow connection, the update notice now shows the name of a friend on Justus 0.2.1 or older instead of "Someone".
- _(patch)_
  [user]: Each other person in an album's members list now has one line saying what they can do and whether their phone has the photos in full (your own row just says what you can do); the note under the list about phones is gone.
- _(patch)_ [user]: Deleting a photo while the album is refreshing now goes through instead of doing nothing.
- _(patch)_
  [user]: Each other person's line in an album's members list now says how many photos their phone has in full (for example "has 2 in full"), and fits on one line, and the list now says what Collaborators and Viewers can do.
- _(patch)_ [user]: When someone deletes a photo you had opened in full, the message now says your phone still keeps a hidden copy.
- _(patch)_ [user]: The photo view shows just the photo, and More options is now a vertical ⋮.
- _(patch)_
  [user]: Member rows, the delete message and the Waiting screen now say plainly who sees what: what each person has in full, who the photo no longer shows for, and that the album owner sees your three words.
- _(patch)_ [user]: A member who only has previews now reads "has previews only"; one with no photos reads "has no photos yet".
