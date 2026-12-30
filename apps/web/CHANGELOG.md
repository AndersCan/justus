# Changelog

## 0.6.0

<sub>2026-12-30</sub>

- _(minor)_
  [user]: Share and Delete are now one tap away when you open a photo. A video that is on your phone starts by itself without sound, and a speaker button turns the sound on.
- _(minor)_
  [user]: An album made with version 0.5.0 or older, or one that got a new Admin back then, can only be looked at now. All your photos and videos in it stay on your phone. To add more, start a new album with the same people.
  [user]: If your phone was off for so long that an old album went on without it, ask the Admin for a new link. You keep the photos you have.
- _(patch)_
  Types, calls and machines for albums that hold originals. An album can be made as one and keeps its kind on every phone, and takes photos as they were picked: they are shared byte for byte and streamed from the drive. A phone can clear its originals that another phone in the album confirms it has, and fetches them again when they are opened.
- _(patch)_ [user]: Your answer to "Is the new phone yours?" only counts for the phone you were asked about.
- _(patch)_
  [user]: A new phone that waits for a yes from your old one shows your name in your albums, not a computer's.
  [user]: When Justus was closed on the computer whose code you scanned, your phone tells you to show a new code.
  [user]: Deleting a photo you added says when your own computer keeps it for 30 days.
  [user]: A phone that already has albums says at once that it can't get the albums of a lost one.
  [user]: Removing someone from an Originals album also warns about photos that may be only on their phone.
  [user]: On a computer without a screen, `justus status` and `justus pair` say what needs a screen and what to do.
  [user]: With a screen reader or a keyboard, you stay in a sheet when it goes to its next step.

  A computer counts the 30 days of files that are in no list by the days it looked, so a wrong clock ends none at once.

- _(patch)_ [user]: Delete also works while another photo is still being deleted.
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
  Leaving an Originals album also counts photos of others whose other phones were not seen for 30 days. A picked original is stored unless its very bytes are on this phone already. A computer counts the 30 days of deleted photos and albums by the days it looked, so a wrong clock ends none at once. A photo the Admin took out does not come back into the deleted photos after its 30 days. A deleted photo that could not be read in time is tried again before the album's bytes are cleared, and its file is on the disk before that.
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
  [user]: Menus stay on the screen when your phone uses larger text, and small links and tabs are easier to tap.
  [user]: Files that can't be added are no longer left out without a word, and Retry shows only where it can help.
  [user]: An Originals album says before you add that everyone here, now and later, gets the original photos, which can include where they were taken.
  After a delete, keyboard focus goes to the next photo. Muted text is darker in light mode. A computer names a deleted photo that has no small picture by its file.
- _(patch)_
  [user]: In albums from the first version of Justus, a screenshot or a very large photo from someone else shows its name in the grid. Tap it to open it.
  [user]: A GIF, AVIF or BMP, or a photo above 64 megapixels, that someone else added with the first version of Justus no longer opens.

  A PNG or WebP that is too large to open is refused when it is added to an Originals album. An invite taken back while the phone reads its albums does not show, and one sender holds at most 10 such invites. The test of the desktop commands stays off the public network.

- _(patch)_
  [user]: You can close Reports while a report is still being handled, and a new report that comes in at that moment shows up right after.
- _(patch)_
  [user]: Your albums, friends and blocked people stay when the phone runs out of battery or its storage gives an error while Justus saves. If what was saved is damaged, Justus uses its last good copy and tells you.

  Saved JSON files reach the disk before they replace the old one, and each keeps its last good copy as `<name>.last`. A damaged file moves to `<name>.damaged-<time>`. Reading a whole file writes a missing or older copy, and a copy that cannot be replaced is deleted. When `justus.json` stays unreadable its copy is used; without one the store opens nothing and writes nothing.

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
  [user]: In an Originals album, Details of a photo says that it is the original, with its file type, size and whether it is HDR. The HDR note under each photo is gone.
- _(patch)_
  Removes the developers' copy editor (`dev:copy`, `copy:pr`), the video switch that was always on, and exports nobody used. A hold ask is answered in one place. The phones stage an original as `.bin`; the backend tells the format from its bytes.
- _(patch)_
  [user]: The details of a photo say who has it once, in the list. Under the name of somebody who doesn't have it yet, you see if it is on its way or their phone isn't connected.

  Blocking, handling a report, reading or renewing a friend link, and the answer to one are each one state.

- _(patch)_
  [user]: Photos that arrive while you have an album open stop being marked New when you leave the album, also the ones you did not scroll to.
- _(patch)_
  [user]: When you are let into an album, a short message says so. It no longer stays under the title for a while.

  The join machine no longer has states for an album that opened.

- _(patch)_
  Adding a computer and getting albums back on a new phone share one machine and one sheet: both bring a code back to the computer that shows it.
- _(patch)_ A computer shows both its codes with one machine, and Your computers reads whose the computer is from one place.
- _(patch)_
  The sync machine no longer has a state of its own for an album whose Admin has not approved yet: the album itself says so.
- _(patch)_
  The folders machine has one state and one event for every change to an album.
  Loading the album list has one event, and the states that create, open and rename carry what they need.
- _(patch)_
  The requests machine sends one Accept and the answers of Accept all from the same state. A No only goes out through Decline, once its Undo is gone.
- _(patch)_
  The people machine has one state and one event for every change to an album's people, and no longer copies which page is on screen.
  A change that could not be saved shows its error only on that album's People page, and opening that page asks for the join requests once.
- _(patch)_
  The join machine has one state, with the reason, for a link that stopped working. The sheet and the paste box take their words from the same place.
- _(patch)_ The join machine has one state for a request that waits, with the step it waits for.
- _(patch)_
  Every machine asks the backend through `askBackend`, which types the result and hands a failure on with its message and code. `runInvoke` is gone.
  The download speed machine has one state for a shown speed.
  The preferences machine has one event for a changed choice.
  The invite link machine has one event for a new link and one state for links being turned off, one or all.
- _(patch)_
  [user]: When you change the quality of a video while it is being added, it starts again in that quality, after any photos that are being added.

  The step "Starting again" is gone: the video goes back to the front of the queue and is checked again.

- _(patch)_
  [user]: After you accept someone, a short message says they are in, instead of a card that stays on the page.

  The requests machine no longer follows the album's member list.

- _(patch)_
  [user]: When you come back to Justus, an album says it is connecting again before it says nobody is connected or suggests WiFi, unless it already suggested WiFi. Both can come up to 15 seconds later than before.

  The WiFi hint and "Connecting to ..." are read from the presence clock instead of a machine with two timers of its own. Either can come up to 15 seconds later when the clock was running already. Both waits start again when the person comes back to the app or the device wakes. A hint that already shows stays until somebody is reached.

- _(patch)_ [user]: After you leave an album, a short message says so and goes away by itself. There is no line to dismiss any more.
- _(patch)_
  [user]: In an Originals album, a phone that can't open iPhone photos shows them without HDR, or shows the small copy. The original isn't changed.
  Phones no longer make JPEGs for each other: each fetches the original and converts it for its own screen. The peer messages, `/made` files and the native HDR joining are gone.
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
  [user]: An answer that couldn't be sent keeps its error, a request that wasn't accepted is no longer listed as waiting, and a friend link from somebody you blocked says so when you open it.
- _(patch)_
  [user]: Leaving an album you led on a lost phone now counts every photo that may be only on your new phone or your computer. That includes ones you haven't opened there yet, and your own are no longer called photos from others.
- _(patch)_
  [user]: On a new phone you can share photos and videos you added on the lost one, from albums of smaller copies too. The sheet for a new album with the same people no longer sits too low. Somebody who was removed from an album is no longer offered to save or share the photos of others there, which always failed.
- _(patch)_
  [user]: The live log has one filter, Show technical entries. It changes only what you see: Copy and Download include those entries either way.
- _(patch)_
  [user]: An album that let you in but can't be opened is listed under "Couldn't join" instead of "Waiting to join".
  [user]: A big album on a slow phone shows its photos also when the first look takes a few seconds longer.
  [user]: When Justus couldn't check who has the photos of an album, it checks again by itself after a minute.
  [user]: One deleted photo your computer cannot read no longer keeps the other deleted photos from being kept.
- _(patch)_
  [user]: When you decline somebody and close Justus while Undo still shows, your No is sent the next time it opens.
  [user]: When originals were cleared on your computer, your phone says how many it doesn't have, not that it has everything.
  [user]: A big album that is slow to read no longer holds up the others: its photos show as soon as they are read.
- _(patch)_
  [user]: The top of the page keeps a small gap from the status bar, so the first card no longer touches it on phones with a notch.
- _(patch)_
  [user]: Clearer wording when you remove someone, when a computer may keep a deleted photo, and on the notices on a new phone.
- _(patch)_ [user]: An album that is ending and has no photos no longer says photos may still come on a computer.
- _(patch)_ [user]: A photo opened full screen shows fewer buttons: Details and Delete are now under the three dots.
- _(patch)_ [user]: The details sheet no longer says a photo is arriving when every phone that has it is off.
- _(patch)_ [user]: Paste stays grey while someone waits for your answer to a join request.
- _(patch)_
  [user]: The Admin can turn off saving and sharing of others' photos for one person, on the card of somebody who asks to join and on that person's page. Off holds on every phone and computer of that person, and their own photos can still be shared.
  [user]: On a phone, screenshots and recordings are blocked while an album or its photos are open, for a person with it off. A computer doesn't block screenshots.
  The new `isSharingOff` flag on a member or viewer entry in `/members.json` and `/viewers.json` (see docs/adr/0012-sharing-per-person.md): the backend refuses the copy, the page leaves out the buttons, and the phone apps block screenshots with `share.block_screenshots`.
- _(patch)_ [user]: Photos in an album that was still loading are no longer marked New after you restart the app.
- _(patch)_
  [user]: An album's page is calmer: photos start higher, Add is the one filled button, and a notice that another phone needs an update is a quiet line.
- _(patch)_ [user]: Making an album takes less reading: pick Originals or Smaller copies, and one line says what your choice means.
- _(patch)_
  [user]: Before you add to an Originals album, Justus names what goes along with the photos: metadata such as location and date taken.
- _(patch)_
  [user]: A long album name gets the full width of the album's page, and the line about somebody's older Justus says what stops until it is updated.

## 0.5.0

<sub>2026-12-27</sub>

- _(minor)_ [user]: An album now shows how fast photos and videos arrive. With Download all on, it also counts how many are saved.
- _(minor)_
  [user]: Settings, under Advanced, can now show a photo and its album copy on top of each other, so you can see whether the copy looks different.
- _(minor)_ [user]: Pick one or more of your own photos and videos in an album and share them to other apps.
- _(patch)_ More texts that were written down twice are now kept once. Nothing changes on the screen.
- _(patch)_
  [user]: When your phone won't copy an invite link, the invite sheet now shows the link so you can select and copy it yourself.
- _(patch)_ [user]: An empty album you were removed from no longer shows a plus sign, since you can't add photos there.
- _(patch)_ [user]: Your phone code now stands first under Advanced on an album's People page, and one tap copies it.
- _(patch)_
  [user]: Your profile picture is now locked while it travels, in a way built to resist future quantum computers. New pictures only show between phones that both have this update.
- _(patch)_
  [user]: A photo that is only a small copy on your phone now says so when you open it, and whether the full photo is on its way.
- _(patch)_
  [user]: When you ask to join an album, you choose what this phone gets: all of it, or small copies to save data. Videos over 100 MB and mobile data are each a switch.
  [user]: "Keep everything on this phone" in an album's menu is now "Download all", and it can leave out videos over 100 MB.
- _(patch)_ [user]: The album's name now shows while you wait to join.
- _(patch)_ [user]: Buttons no longer flicker while photos arrive.
- _(patch)_
  [user]: You now have an ID: six words that show friends it's really you. See yours in Settings, and check a friend's by tapping their name.
- _(patch)_ The six words are called your ID everywhere, and Settings shows your own.
- _(patch)_ [user]: The photo you pick for your profile picture no longer leaves a copy behind in the app's own storage.
- _(patch)_ [user]: When something fails, Justus says what, and Details has text you can copy to report it.
- _(patch)_
  [user]: Pick or share up to 200 photos and videos at once, instead of 50. Your phone's own photo picker may allow fewer.

  `MAX_PICK` is 200. On Android the picker opens with the phone's own limit when that is lower, since `PickMultipleVisualMedia` throws above it.

- _(patch)_
  The log screen shows one entry for each try to reach a phone, in plain words, with the technical lines behind a tap or a button.
- _(patch)_
  [user]: Your computer can take join requests while your phone is off. In your album, tap the computer under People and turn on "This is my computer".
- _(patch)_ [user]: Settings shows your home computer, and whether your phone can reach it.
- _(patch)_ [user]: Your name in Settings no longer waits for an album that answers slowly.
- _(patch)_ [user]: Opening and closing a photo or video now moves one picture smoothly, instead of showing it twice on the way.
- _(patch)_ [user]: When you let someone in or remove someone while your home computer is out of reach, Justus says so.

## 0.4.0

<sub>2026-12-25</sub>

- _(minor)_
  [user]: An album can keep everything on your phone. Turn it on in the album's More options, and every photo and video in it is saved, the ones already there and the new ones, over WiFi unless you allow mobile data.
- _(minor)_
  [user]: Videos can be longer than 10 minutes. Justus tells you when one is large. While you add one, it says whether the copy is HD or Full HD. To play a large one, a phone needs this version.
- _(patch)_
  [user]: When Justus opens without a connection twice in a row, your friends, blocks and settings now still load once the connection is back.
  A name starting with a letter that is two in capitals, such as "ß", keeps two initials.
- _(patch)_ [user]: Opening another album while reports are loading or being handled now shows that album's own reports.
- _(patch)_ [user]: Pulling past the first or last photo and flicking back no longer makes the photo jump ahead of your finger.
- _(patch)_
  [user]: A tap on Accept or Decline always counts, also while the list of people asking to join is loading again.
  The Accept all buttons keep keyboard focus after their sheet closes.
- _(patch)_ [user]: A video that waits until your photos are added now says so, instead of "Waiting for the one before".
- _(patch)_
  [user]: Before you delete a photo or video, Justus now just says it will be deleted for everyone, without a line about each phone.
- _(patch)_
  [user]: The line that says who joined an album goes once you have opened that album, so your photos start higher up on your next visit.
- _(patch)_ [user]: When several people ask to join an album, no Accept button stands out more than the others.
- _(patch)_
  [user]: When you check who someone is, both sets of six words now say whose they are, and what to ask them is easier to read.
- _(patch)_ Texts that were written down more than once are now kept once. Nothing changes on the screen.
- _(patch)_
  Groundwork for Kid mode, not yet shown: its machine, the list of events that may leave the page while it is on, and `lock.confirm`, which asks for the phone's own unlock and changes nothing.
- _(patch)_ [user]: Kid mode, a switch in Settings: a child can look at photos and videos, and can't add, delete or send anything.
- _(patch)_
  [user]: Adding a phone by its code works again for people you already share an album with: they're invited to the album. For anyone else, Justus says to send the invite link.

  `photos.enroll` lists nobody any more. It makes a Viewer of the album a Collaborator, sends the friend invite to a proven identity, and refuses any other code.

- _(patch)_
  [user]: If an invite link comes from a newer Justus than yours, Justus tells you to update as soon as you ask to join.

  Invite links carry the peer protocol of the phone that made them (`v`). An ask keeps it, and is marked `whoMustUpdate: "you"` while this phone's protocol is lower.

## 0.3.1

<sub>2026-12-25</sub>

- _(patch)_ Updated dependency `@justus/core` v0.2.1

## 0.3.0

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

- _(minor)_ Tap a person in an album to see the name they joined with, if they use another one now.
- _(patch)_
  Tapping the line that says who has a video now always opens the list. It did nothing when you had hidden the buttons on a photo before it.
- _(patch)_
  Fewer words where you add photos and videos, look at their details and invite people. On an album's People page, sending the invite link is now the main button.

  An album with nobody else in it says "Only you" instead of "1 person", and the details of a photo only you have are one line without a list.

- _(patch)_
  Download in Live logs now opens the share sheet on a phone and gives every log line Justus kept, not only the newest. Clear removes all of them. Nothing leaves your phone until you send it.

  The worklet writes one text file from all log files, and the phone's share sheet takes it from there.

- _(patch)_ The add button just says "Add" and shares a line with the sort.
- _(patch)_
  Retry connects again when Justus could not load your photos.

  After a refused login the transport stopped for good and Retry only sent the request again. Retry and Refresh now start the connection first, and a page that started without one loads again once it is back. The backend logs why it refused a login.

- _(patch)_
  Photos opens on Albums. Open an album to add to it, with the way back at the top. Your photos start higher on the screen.

## 0.2.0

<sub>2026-12-24</sub>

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
  [user]: Start a new album with the people of an album you are in: open the album's ••• menu and tap "New album with these people". You become its Admin.
- _(minor)_
  [user]: Copy your own photos to another album: open a photo's or an album's ••• menu.
  New `photos.copyTo`. Only photos this phone added are copied, and only ones with a small copy.
- _(patch)_ [user]: Before your first album, you agree to the terms once; Report and Block are explained there.
- _(patch)_
  [user]: You can block someone from their sheet in an album or from the friend list, confirm it, and unblock them later in Settings under Blocked people.
- _(patch)_ [user]: You can report a photo or a person in an album, and the Admin sees and acts on reports.
- _(patch)_ Draw the add-video and video player machines; nothing in the app uses them yet.
- _(patch)_ A photo record can carry a video: the grid shows its poster and length, and the viewer plays it after a press on play.
- _(patch)_ Video encoder port in core, and its implementation for browsers and the desktop app. Not used by any screen yet.
- _(patch)_ The video player tries a failed fetch again by itself.
- _(patch)_
  Adding videos: the job that checks, shrinks and saves picked videos works in browsers and in the phone apps' page. Its rows show under Add photos in the album, on All and on Added by me, with a poster, Cancel, Retry and a High quality switch; a pick, drop or paste takes photos and videos together, and phones get an Add videos button. A phone copies a video that already fits, and encodes it once if the copy is refused. A video interrupted twice ends with a retry and the next one starts; videos wait until the photos of the same pick are added. After Justus was closed, the next start names every video that was not added, but none that landed or that another tab still adds.
- _(patch)_
  Picking a photo or video again while the Undo bar of its delete still shows takes the delete back: the item shows again, its Undo bar goes, and nothing is deleted. Before, the app said it was already in the album and then deleted it. A pick made while a delete runs is added after it, and a delete whose Undo bar closes while photos are being added is sent once they are in.
- _(patch)_ Help ends with the software by others that videos brought into the app, each with its license.
- _(patch)_
  [user]: Albums now count photos and videos apart, and the words around adding, watching and deleting name videos too.
  [user]: On a narrow phone or with large text, album names and album counts are no longer cut off or squeezed.
- _(patch)_
  The row of a video being added says how large the picked file is and how small the copy gets ("Shrinking from 120 MB to about 19 MB…"), and the High quality switch says what pressing it does to that size. A video that is copied as it is no longer says it is made smaller, and no estimate is larger than the picked file.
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
- _(patch)_ The High quality switch for a video now says that everyone who plays it also uses their data and storage.
- _(patch)_
  A video that is too long to add now says so right away on Android, also when the phone is nearly full.
  The page sends the longest length with `media.pickVideos`, and Android reads the length before it copies the file. An unknown length is copied and checked afterwards, as before.
- _(patch)_
  The video texts follow the voice guide: phone, connected, deleted for everyone, and shorter. "Who has this video" says who only has a still picture.
- _(patch)_
  In the Linux app a picked, dropped or pasted video is refused at once, with the advice to add it from a phone. Before, it was read first and then the app said to pick it again.
- _(patch)_ A computer that can play a video's sound but not its picture says so, instead of playing the sound over a black picture.
- _(patch)_ [user]: Accept now lets in only the person you saw on the request, even if the request changes while you tap.
- _(patch)_ [user]: Names from other phones can no longer hide or reorder letters.
- _(patch)_
  [user]: When an album can't take photos because someone is being removed, Justus now says so.
  An invitation that ends while it is looked up or sent is not kept. A failed owed move gives its reason. Old copies are cleared in one pass over the index.
- _(patch)_
  [user]: When a photo can't be prepared for sharing, Justus now tells you it was left out.
  An Admin's phone clears a person's old drive only once their new one lists each photo and small copy, not as many.
  A `photos.add` always needs a prepared copy and its small copy; the in-band bytes path is gone. `PickManyResult` and the share inbox carry `skipped`.
- _(patch)_
  [user]: Someone you block after inviting them is no longer let into the album.
  [user]: An invite you send to a friend whose phone is off is now kept, even if you close Justus right away.
  An invite is saved as owed before it is sent, and one taken back while it is being sent stays taken back.
- _(patch)_
  [user]: An album stays with the Admin who made it. To hand things on, make a new album and invite the same people.

  [user]: If someone made you the Admin of their album, its old invite links end once. Share a new one from the album.

  Phones no longer start or take a handover. An album an earlier version handed over is still followed, and moves once to a new key at the new Admin's next start.

- _(patch)_
  [user]: An album you name right after opening Justus is now made. If one can't be made, Justus says so and keeps the name.
  `startAlbum` waits for the list of albums still being read, up to 10 s.
  After a failed create the list is read again, so an album the phone made late is taken instead of made twice. Cancel forgets the kept name.
- _(patch)_
  A video that comes out too large in the browser is made again from the size its pieces add up to, not from what has reached the file, so it ends less far below the size that fits.
- _(patch)_
  A video that plays on after a jump is no longer loaded again every 20 seconds in the Linux app and WebKit, and shows no spinner over the picture. A jump that never lands goes on at the place it went to. A video that stops again soon after each load is tried less and less often.
- _(patch)_
  The sheets for leaving an album and removing a person, and the note about a deleted video, no longer count a phone with only a video's still picture as having the video.
- _(patch)_
  The album page's line about photos on their way no longer counts videos: a video comes only when someone plays it, and the line went away as soon as its still picture had arrived.
- _(patch)_
  When your phone is too full to play someone's video, Justus now says so, and you can play it once you've made room.
  The video route answers 507 when there is no space, and the player stops trying until play is pressed.
- _(patch)_ The sheet that deletes an album keeps its count of photos and videos while the list loads again.
- _(patch)_
  A video from someone else no longer stops for lack of space while there is still enough for the rest of it.
  Once let in, a video may use half of the spare space. The headphone and lock screen buttons try again like play does, and a late 507 no longer stops a video that plays.
- _(patch)_
  Deleting a photo or changing who is in an album no longer says it failed when it was only waiting for a video to be added.
- _(patch)_
  A page opened while the closing photo steps its entry out of history waits for that step, which used to undo it.
  When an album is deleted while one of its photos is open, Your albums replaces the album's entry in history.
- _(patch)_
  Copying a video to another album stops at once when you tap Stop, and no longer holds up leaving, deleting or changing that album.
  A copy gives way twice to photos and people let in, then keeps its turn; Stop, Leave, Delete and Remove always get in. A copy that waits behind another can be stopped too.
- _(patch)_
  A video that is already playing goes on when the phone cannot tell in time how much of it is here, instead of stopping with "not enough free space".
- _(patch)_
  A video that couldn't be copied to another album is called a video, not a photo, and the album's menu says "Copy your photos and videos to another album" when a video is among what you added.
- _(patch)_ Shorter and clearer lines about videos: while one is being added, on who has it, and in Help.
- _(patch)_
  After a Remove the app sends a new invite link instead of one from before it, which the removed person cannot ask through. The album's links carry an optional `beforeRemove` mark for this. An ask through a new link also arrives when the asker's clock is a little behind.
- _(patch)_
  [user]: Removing someone from an album no longer changes anything for the people who stay, and the invite link keeps working.
- _(patch)_
  An album's open ••• menu keeps its entries. "Copy your photos" came in at the top once the photos were read, all others moved down, and a tap on Delete album opened New album with these people.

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
