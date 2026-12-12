# Changelog

## 0.5.0

<sub>2026-12-12</sub>

- _(minor)_ [user]: A tapped photo grows from the grid into full screen, and shrinks back into its place when you close it.
- _(minor)_ [user]: After you delete a photo, you see "Removed from Ben's phone." once his phone has let go of it.
- _(minor)_ [user]: Each request to join an album says which of your invite links it came through.
- _(minor)_
  [user]: An album now says how many photos are still waiting for which friend's phone, and how many are on their way to yours.
- _(minor)_
  [user]: Previews of photos your friends add now arrive by themselves while you are both online, so the album fills in without you opening each photo.
- _(minor)_ [user]: The first Welcome card now says no server in the middle keeps a copy of your photos.
- _(minor)_
  [user]: Join screens show the album and person's name only once the person who invited you has answered; a name typed into a link is never shown.
- _(minor)_ [user]: An album page no longer says who gets your photos under Add photos, on the drop card or in an empty album.
- _(minor)_ [user]: After you're removed from an album, it shows only the photos already on your phone; the others no longer arrive.
- _(minor)_
  [user]: If an invite link names a different album than the one you asked to join, the waiting screen says so and makes Cancel request the main button.
- _(minor)_
  [user]: Justus now shows up when you share photos from another app. The photos wait in Justus until you can add them to an album.
- _(minor)_
  [user]: After a restart, your phone opens and shows your albums even when another phone's newest change never reached it.
- _(minor)_
  [user]: A friend's phone that has been away 3 days or more now reads as "last had it" with the day, so you are not told it still has your photo.
- _(minor)_
  [user]: A join request says when someone with the same name is already in the album, and people with the same name show when each was last connected.
- _(minor)_ [user]: A photo held by two people with the same name says how many phones have it.
- _(minor)_ [user]: Adding photos shows its progress on the add button and says when it is done, wherever you are in Justus.
- _(minor)_ [user]: An album says how many new photos are in it and who added them.
- _(minor)_ [user]: The delete dialog now says once that other phones stop showing the photo and drop their copy when they connect.
- _(minor)_ [user]: "Removed from Ben's phone." shows when his phone drops a deleted photo, however long he was away.
- _(minor)_ [user]: The Who has this photo sheet says that copies someone saved or sent outside Justus aren't on its list.
- _(minor)_ [user]: An album's Admin can leave it by handing it to someone who can add photos.
- _(minor)_ [user]: When you have taken over an album as its Admin, people you let in get in, even when the old Admin's phone is off
- _(minor)_
  [user]: While you hand an album on, the new Admin's row no longer offers Remove or Stop adding photos, and the hand-over confirm now says you can still stay Admin until they have the album; calling it off too late tells you they already have it.
- _(minor)_
  [user]: Album members whose phone is off now read "Phone off, last seen …" instead of just "last seen", and the connected count and delete words agree.
- _(minor)_
  [user]: A friend let in after you now shows you their photos once both phones are on, even if yours was off when they joined.
- _(minor)_
  [user]: A photo's line now says "Waiting for Ben's phone" while his phone is off, and his Photos count adds how many are waiting.
- _(minor)_ [user]: Who has a photo, and the note after you delete it, read the same wherever you open the photo from.
- _(minor)_ [user]: A join request says which link it came through, like "the 1-day link you made at 09:40".
- _(minor)_ [user]: The Who has this photo sheet says no server in the middle keeps a copy.
- _(minor)_
  [user]: A join request from someone you removed says so, like "You removed Ben on 12 Nov", and Accept all leaves them out.
- _(minor)_ [user]: Opening an album keeps its New marks until you leave it; scrolling Photos > All no longer clears them.
- _(minor)_ [user]: If a link you asked with has ended, you can ask again with another link that still works.
- _(minor)_ [user]: An album says who added its new photos: "3 new from Ada, 2 from Cy".
- _(minor)_ [user]: Justus no longer contacts Google while you use it.
- _(minor)_
  [user]: Your invite links are listed with when each ends; copy one again or end just that one, and make another link any time.
- _(minor)_
  [user]: With a screen reader, an open photo is a window named after the photo, the page behind it is out of reach, and closing it puts you back on that photo.
- _(minor)_ [user]: A Photos group with photos taken in an earlier month says how many, and a tap shows them by date taken.
- _(minor)_ [user]: Admins can hand an album to a member from that member's row on Invite & members.
- _(minor)_ [user]: With a screen reader, each toast is said once.
- _(minor)_
  [user]: Tap a person on an album's Invite & members to see four words; when they tap you on their phone, they see the same four, so you can tell it is really them.
- _(minor)_ [user]: Tap a friend in Settings to check it's really them: you both see the same four words.
- _(minor)_
  [user]: When several people ask to join, you can let them all in at once so they can add photos, not only to look.
  `requests` machine: `ACCEPT_ALL_AS_VIEWERS` is now `ACCEPT_ALL { folderId, requesterKeys, role }` and `ALL_ACCEPTED_AS_VIEWERS` is now `ALL_ACCEPTED { count, role }`.
- _(minor)_
  [user]: When you pick an album for new photos, each album now says how many phones they go to.
  [user]: An album's member count now stays right after the Admin removes someone or hands the album to someone else.
- _(minor)_ [user]: A friend's invite now shows who is already in the album, and Add a friend tells you they will see those names.
- _(minor)_ [user]: Removing a friend can also remove them from the albums you run: tick the box in the Remove dialog.
- _(minor)_ [user]: Your albums now names the phones that still have an album you deleted, until they connect and drop it.
- _(minor)_ [user]: Tap "Ben wants to join" on your album to open his request.
- _(minor)_ [user]: A friend's sheet lists the albums you share with them, and lets you add them to another album you run.
- _(minor)_ [user]: Decline a friend's invite to an album; the Admin sees you declined and can clear it.
- _(minor)_
  [user]: An album's Admin can put a Viewer's ask to add photos away with Not now, from the album page or the Viewer's row.
- _(patch)_ [user]: The dots on the welcome screen stop moving once they have met.
- _(patch)_ [user]: After you copy an invite link on an album, the line says when the link stops working.
- _(patch)_ [user]: A message from the page you left no longer covers the next page.
- _(patch)_
  [user]: Each person in an album's members list now has one plain line: "In · can add photos", "In · can only look", or "Hasn't joined yet" for a friend you invited.
- _(patch)_
  [user]: After you are removed from an album, each photo you kept says "On your phone", and "Who has this photo" no longer names people your phone can't hear from.
- _(patch)_ [user]: After you remove someone, a photo they had says they keep a copy, and so does Delete.
- _(patch)_ [user]: Photos that reached your phone since you last looked say New, and each album card says how many.
- _(patch)_ [user]: Justus opens on the album you looked at last.
- _(patch)_ [user]: The waiting screen shows the album and person's name as soon as their phone answers.
- _(patch)_ [user]: The removed album says no more photos will arrive.
- _(patch)_ [user]: Copy invite link now copies on the first tap, even right after the app reloads.
- _(patch)_
  [user]: Each person in an album's members list now reads one line, such as "Can add photos" or "Can only look", with a dot by the name that is filled when they are connected right now.
- _(patch)_ [user]: When the Admin lets you into an album, the album says you're now in it.
- _(patch)_ [user]: When you leave an album, Your albums says you left it until you dismiss the line.
- _(patch)_ [user]: When someone leaves an album you own, the album says "Ben left this album." until you dismiss it.
- _(patch)_ [user]: On a slow first start, the App lock offer after your name now waits for the phone instead of being skipped.
- _(patch)_
  [user]: When a friend's phone is in two of your shared albums and goes quiet, both albums now say when it last had the photo.
- _(patch)_ [user]: The "Who has this photo" sheet no longer tells a Viewer about removing people.
- _(patch)_ [user]: A Viewer's phone now says what another Viewer's phone has, the same as the Admin's.
- _(patch)_ [user]: Share photos to Justus from Google Photos or Files, tap an album, and they are added to it.
- _(patch)_ [user]: Photos you add together show in the order you picked them, first picked on top, on every phone.
- _(patch)_ [user]: An album's page now says which friends' phones still have a photo you deleted, until they connect and drop it.
- _(patch)_ [user]: Add photos from Photos > All or Added by me: pick them, then choose the album.
- _(patch)_
  [user]: A photo you delete now shows which friends' phones still have it, even when a friend deleted it from their own phone, until they connect and drop it.
- _(patch)_ [user]: Archive says it hides the album on this phone only; an archived album's page offers Restore.
- _(patch)_ [user]: An archived album's row opens its page, where waiting join requests can be answered without restoring it.
- _(patch)_
  [user]: A photo's holders line names whose phones have its preview, such as "On your phone. Preview on Ben's phone", and the Who has this photo sheet says what a preview is.
- _(patch)_
  [user]: Each member row on Invite & members says which of the album's photos that phone has, such as "1 full photo, 2 previews".
- _(patch)_
  [user]: Changing how long the invite link works right after tapping Copy or Send now changes the link you send, not just the picker.
- _(patch)_ [user]: A request to join an album you just took over shows up on your open album page without reloading.
- _(patch)_ [user]: A photo only on your phone says which friends it is on its way to, such as "On its way to Ben's phone".
- _(patch)_
  [user]: After you ask to join, the waiting screen says the one thing to do (keep Justus open) and why the inviter may ask for your three words.
- _(patch)_ [user]: When someone new joins an album, the album's page says so, even if your phone was off.
- _(patch)_
  [user]: When you remove someone from an album, the photos they never opened can't be fetched with the album's old keys, not even by a changed app.
- _(patch)_ [user]: When an album's Admin hands it on and leaves, the photos they added stay in it for everyone.
- _(patch)_
  [user]: An album's people list says who left and handed it on, and to whom. Leaving an album by handing it on now says your photos stay and that the new Admin's phone copies them first.
- _(patch)_ [user]: Inside an album, each photo shows a dot in the colour of the person who added it, the same colour as in Members.
- _(patch)_
  [user]: After the Admin removes someone, a phone that was off at the time moves to the album's new keys once it and the Admin's phone are both on, in either order.
- _(patch)_ [user]: When the album's Admin hands it to someone else, everyone else in the album reads who the new Admin is.
- _(patch)_
  [user]: When your phone starts while a friend's is already on, an accepted request, an album you handed on, or a note that you deleted an album now reaches them straight away.
- _(patch)_ [user]: After an album is handed on, a past Admin's photos no longer say they are on her phone.
- _(patch)_ [user]: If the person who invited you ends the link, your phone now says so and tells you to ask for a new one.
- _(patch)_ [user]: With a screen reader, a Members row says "Phone off" once, and Ben's phone going off is read out.
- _(patch)_ [user]: After you decline someone's request, the album page keeps saying who you declined after the notice goes away.
- _(patch)_ [user]: Before you leave an album, it says whose phones lose the photos you added and which ones no other phone has yet.
- _(patch)_ [user]: With a screen reader, a delete or Leave sheet says its text with the Keep button.
- _(patch)_ [user]: An album you handed on while your phone was off now leaves your phone when it is back on.
- _(patch)_ [user]: The Invite section says anyone with your link can ask to join, and nobody sees a photo until you accept them.
- _(patch)_
  [user]: Before the Admin removes someone, the Remove sheet says how many photos their phone keeps and whose phones lose the photos they added.
- _(patch)_ [user]: Asking again with a link the album's earlier Admin sent now reaches the new Admin.
- _(patch)_
  [user]: Asking to join right after the album was handed to a new Admin no longer stalls when the old Admin's phone is unreachable.
- _(patch)_
  [user]: With App lock on, the app switcher shows Justus's icon, never a photo, and follows the phone's screen lock at once.
  [user]: With App lock on, screenshots inside Justus are blank.
- _(patch)_ [user]: Photos added while a friend's phone was off now show as previewed on it soon after it is back.
- _(patch)_ [user]: A request made with an earlier Admin's link no longer stalls while that person's phone is off.
- _(patch)_ [user]: After one phone restarts, the other finds it again within seconds instead of minutes.
- _(patch)_ [user]: After an album is handed on twice, every photo from the earlier Admins still opens in full.
- _(patch)_ [user]: Tapping Leave album, Archive or Delete right after the album list refreshes now works instead of doing nothing.
- _(patch)_
  [user]: After the Admin removes someone, the toast says whether that person's phone learns it now or the next time it connects.
- _(patch)_ [user]: Help now says the album keeps a smaller copy of each photo, and your original stays on your phone.
- _(patch)_
  [user]: A phone with many photos shows all of them again, and new photos keep appearing, instead of the photo list going stale.

  `photos.list` answers in pages of at most 48 KB of photo JSON (`next` names where the next page starts), so a big list no longer goes over ekrooh's 64 KB invoke header and fails. The web joins the pages (#1002).

- _(patch)_ [user]: A Viewer can ask the album's Admin to let them add photos, and the Admin says yes from the album page.
- _(patch)_ [user]: Photos no longer says "No photos yet" while your albums are still loading.
- _(patch)_ [user]: Photos says who joined your albums, also when you can only look.
- _(patch)_
  [user]: After an album is handed to you, its invite links say who made each one, and a request names the link it came through the same way.
- _(patch)_
  [user]: An album no longer shows "No photos in this album yet" after your phone slept while many photos were added: your photos stay in view and the new ones follow.
  A drive whose photo list is not all on this phone keeps its last-read entries, fetches the rest of its file index and pushes once (new `Drive.fetchIndex` port call).
- _(patch)_ [user]: After the Admin stops you adding photos, you can ask to add them again, and the Admin sees your ask.
- _(patch)_ [user]: A new Collaborator can add photos as soon as the Admin accepts, without restarting Justus.
- _(patch)_ [user]: After an album has a new Admin, someone waiting to join reads the new Admin's name.
- _(patch)_ [user]: After your phone restarts, a friend whose phone is off still has the Friend mark in your albums.
- _(patch)_
  [user]: A join request says how to check it is really them (call or ask in person), and while you wait to join, the row says whose answer you wait for.
- _(patch)_ [user]: Under the Members list, Justus says what a preview is.
- _(patch)_
  [user]: An album you are alone in says what happens after you send the invite link, and an album with others says who is in.
- _(patch)_ [user]: After you decline someone, the album page says they can ask again and how to stop it.
- _(patch)_
  [user]: Invite link rows and join requests say the time each link was made, like "the 1-day link you made at 09:40", in your phone's 12 or 24-hour clock.
- _(patch)_ [user]: After an album is handed to you, its Members row says you have the photos in full, without opening each one.
- _(patch)_
  [user]: After you are let into an album, the “You're now in” line goes once you open a photo, and the button to ask for adding photos is grey.
- _(patch)_
  [user]: With a screen reader on, removing someone is announced once, not twice.
  [user]: With a screen reader on, you hear when you are removed from an album you have open.
- _(patch)_
  [user]: Someone you declined who asks again after you ended, turned off or replaced the link now reads that you didn't accept their request, not that it wasn't answered. The End link dialog says what people who ask with that link read.
- _(patch)_
  [user]: Each live invite link on Invite & members has its own Send, so you can send the same link to another friend.
  [user]: Closing the share menu no longer copies the invite link.
- _(patch)_
  [user]: Before you remove someone, the sheet says in short lines what their phone keeps, what leaves your album, and which phones drop their photos now or when they next connect.
- _(patch)_
  [user]: After you are removed from an album, Who has this photo says why only your phone is listed: on your own photo, that the Admin's phone no longer shows it there.
- _(patch)_
  [user]: After you decline someone, the album's Invite & members page says whom you declined and when, for 7 days, even after you close the app.
- _(patch)_ The backend can decline a friend's invite and keeps the declined list on the Admin's album; the button follows.
- _(patch)_
  [user]: When new photos arrive while you look at an album, the photo you are looking at stays where it is, also behind a photo you have open.
- _(patch)_ [user]: Once someone you just let in is out of the album, the album page stops saying they are in.
- _(patch)_
  [user]: The Delete album sheet says someone loses it now only when their phone is connected to yours right now, not when it dropped a few seconds ago.
- _(patch)_
  [user]: The new photos line and the photos coming line now sit together under the add button, so the button no longer moves while photos arrive.
- _(patch)_ [user]: Tapping Paste before you copy a link now shows the three steps for copying it, not a red error.
- _(patch)_ [user]: Join an album and the start screen now put Paste first, and say your friend sends the link in a message.
- _(patch)_ [user]: A Viewer whose ask to add photos was put away reads so, and can ask the Admin again.
- _(patch)_ [user]: A new album shows its empty text above the bottom tabs on small phones, and its invite buttons sit under it.
- _(patch)_ [user]: Members opens at the top of the page when you come to it from a scrolled album, so Leave album is in reach.
- _(patch)_
  [user]: Opening or pasting a link Justus cannot read while it is checking a join link no longer restarts that check: the screen stays as it is and the check keeps running.
- _(patch)_ [user]: When someone declines your request twice, the sheet now says so and only offers Close.
- _(patch)_
  The Android build lane fails when the release bundle lacks arm64-v8a native debug symbols or a non-empty R8 `mapping.txt`.
- _(patch)_ [user]: Album, invite and Help rows now share one look, and an invite is outlined instead of in a card.
- _(patch)_ Remove emulator and device walk checks from CI; device checks are a manual suite now (`.maestro/README.md`).
- _(patch)_ [user]: Welcome screen wording is clearer: the intro cards and the name prompt now read in plain words.
- _(patch)_ [user]: The name field in Settings no longer mixes your typed name with the saved one when the page opens.
- _(patch)_
  [user]: An ask you put away with Not now stays put away for the person who asked. Once the put-away list is full, Not now shows an error and the ask stays waiting.

  The put-away read has a 2 s timeout, and a put-away write that would pass the 64 KB read cap is refused instead of dropping the oldest asks.

- _(patch)_
  [user]: Screen readers announce the line that says you are no longer in an album as it appears.

  The empty-state card uses the design card class.

- _(patch)_
  [user]: The start screen fills only the button to press next, and the Remove sheet no longer names two phones with the same name the same way.
- _(patch)_
  [user]: A failed Accept no longer forgets that you said No to that person earlier.

  The asked-again mark is set only for a re-ask through the link that was declined.

- _(patch)_
  [user]: Asking again after a No through a link that ends sends that end again, and a link Justus could not read during a check no longer leaves an error on the ask screen.
- _(patch)_ [user]: Going back from Members to the album opens it where you left it.
- _(patch)_ [user]: If App lock cannot be turned on during setup, the message says you can turn it on later in Settings.
- _(patch)_ [user]: Paste with nothing copied shows how to copy a link also when you are already in that album.
- _(patch)_ [user]: When you are alone in an album, Copy invite link stays at the top while the photos load.
- _(patch)_
  [user]: The Asking to join card says in one short line to check the words match, and the waiting sheet says that Close keeps your request.
- _(patch)_
  [user]: The note after Copy invite link is shorter and says first when the link stops working; the link-time picker and the start screen's link box each say what they are for.
- _(patch)_
  Logs: media routes leave out the album-key-derived file name; the own-phone holder read logs holders.read; a hold dropped as unheld logs holding.skip why=unheld.
- _(patch)_
  [user]: Handing an album on waits until the new Admin's phone has caught up with every earlier Admin's photos, also those the leaving phone had not opened yet.
- _(patch)_
  [user]: Deleting a photo now offers Undo for a few seconds, as declining a join request does; the photo leaves the other phones only once that time is up.
- _(patch)_ [user]: The "is in" card goes once the album's member list no longer names the person, even if it never did.
- _(patch)_ [user]: On a small phone, a new album's Copy invite link button shows without scrolling again.
- _(patch)_ [user]: On a narrow phone, an album invite shows the album's name in full, with Join and Decline below it.
- _(patch)_ [user]: If a photo delete fails, you are told even when you started another delete after it.
- _(patch)_
  [user]: A photo you delete and then reload the page within its Undo window stays deleted: the delete is sent when the album shows again.
- _(patch)_
  [user]: While you wait to be let in, the dialog says your request has no time limit and is answered when you are both online.
- _(patch)_ [user]: After Copy invite link, the note says to paste the link in a chat with the people you want in.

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
