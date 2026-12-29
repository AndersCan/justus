# Breaking changes

Newest first. A change that breaks saved data, links, the peer protocol or the
app's backend API adds an entry here in the same PR, and raises the version it
breaks (`apps/backend/src/versions.ts`). A change to a file on a drive needs a
peer protocol no release has shipped: when the first section's protocol is
already in a release tag, raise `PEER_PROTOCOL` and start a new first section
`## Unreleased · peer protocol N+1`. `node scripts/check-peer-protocol.ts`
checks this.

## Unreleased · peer protocol 8

- **An album made with v0.5.0 or older, or one that was handed over, can only be looked at** (an album record in `justus.json` without an album key, with an `adminChain` of more than one or with a written `handover`; `apps/backend/src/albums/old-album.ts`). It used to get a key and new drives at the Admin's next start, and every other phone followed. Who: anyone whose album was not opened with v1.1.0 to v1.4.0 on the Admin's phone. Each phone keeps all photos it has, says that the album is from an old version, and sends and takes nothing in it. Do: start a new album with the same people. An album that got its key with v1.1.0 to v1.4.0 goes on as before, and so does one made with v0.6.0 that has a key.
- **Somebody whose phone was off when an album got its new key needs a new link** (the `move` of an `offer` is gone, and `moving` and `movingUnknown` of an album record are read once, to sign that these people are out). Who: a member whose phone was not on together with the Admin's phone since an album from v0.5.0 or older, one that was handed over, or one with a Remove on v0.6.0 got its new key. They leave the Admin's people list, no phone serves them, and they keep the album as they had it, with all their photos, to look at. Do: send them a new link. They join as anybody does, and get the album beside their old copy, or in its place when the copy has a key.
- **A phone that never opened a version after v0.2.4 stays off the network while its first album is on it** (that album is on the drive the phone meets everybody with). Who: anyone who goes from v0.2.4 or older straight to this version. The album is there to look at. Do: save its photos, then delete the album from the phone; after that Justus connects.
- **An album can hold original photos** (`/folder.json` gains `kind: "originals"`; a photo's metadata there gains `original` and its file is stored as it was picked; new drive files `/made/<photo>/<n>.jpg`; the adder's phone writes `/held/<id>` too; new peer messages `holdAsk`, `holdAnswer`, `formatAsk`, `formatMade` and `formatNo`). Who: anyone whose phone is on protocol 7 or older: it and an updated phone stop syncing, in every album, and both say which one needs the update. Do: update Justus on every phone; what was added meanwhile then arrives, and nothing is lost. A Remove waits for the update too: update every phone in the album after one.
- **Friend links can't be read by an older version** (a friend link carries `f=`, `o=` and `a=` after the `#` of the page link, or after `justus://join?`; `apps/web/src/utils/friend-link.ts`). A pasted or opened one on v1.4.0 shows "That isn't a Justus invite link. Copy it again, then tap Paste." Both paths run the same parser, which finds no invite code in it (`apps/web/src/utils/invite-link.ts:132`, `apps/web/src/machines/sharing/join-request-machine.ts:471` and `:628`). Who: anyone on an older version who is sent a friend link. Do: update Justus, then open the link again.
- **A new phone that takes a lost one's place signs before the computer does** (new peer messages `newPhoneOffer` and `newPhoneAgreed`; `newPhoneNamed` carries only what the computer signed; see [ADR 0011](docs/adr/0011-a-lost-phone.md)). Who: nobody on a release, as none has these codes yet; on a build from `main`, a phone and a computer from before and after this change can't bring back a lost phone's albums together: the phone says that the code is too old after 15 minutes. Do: update Justus on both.
- **A new phone no longer leads the albums of the lost one** (the peer message `adminDrive` and the fields `takeovers` and `adminWords` of an album record are gone; `apps/backend/src/new-phone/without-takeover.ts` opens an album saved with them as it was before; see [ADR 0011](docs/adr/0011-a-lost-phone.md)). Who: nobody on a release, as none had them; on a build from `main`, a new phone that led albums can only look at them after the update, and photos it added there show only on that phone; somebody it let in keeps their copy, still sees the new phone as Admin, and gets nothing more. Somebody the lost phone let in just before keeps the album and their photos, but is not among the "same people" of a phone that had not heard of them. Do: update Justus everywhere, then make a new album with the same people, and send its link to whoever is missing.
- **A person's own computer, a new phone after a lost one, and friend links use new messages** (`justus/answer/v1` carries `devices`, `computerClaim`, `computerIsYours`, `computerCodeOff`, `yourAlbum`, `yourAlbumGone`, `yourPeople`, `albumKept`, `albumGoneHeard`, `newPhone`, `newPhoneClaim`, `newPhoneNamed`, `newPhoneCodeOff`, `newPhoneDrive`, `friendAccept`, `friendConfirmed` and `friendLinkOff`; see [ADR 0009](docs/adr/0009-a-person-has-devices.md), [ADR 0010](docs/adr/0010-friend-link.md) and [ADR 0011](docs/adr/0011-a-lost-phone.md)). Who: anyone on v1.4.0 or older. A phone or computer on protocol 8 refuses theirs, so none of these reach it: they can't add a computer of their own, a computer on the older version can't be added, and they don't see that somebody in their album has a new phone. Do: update Justus on every phone and computer.
- **Going back to v1.4.0 loses what it does not know about your albums** (album records in `justus.json` gain `kind`, `ofPerson` and `asPerson`, among others; v1.4.0 drops them at its first save). `STATE_VERSION` stays 2: with a higher number v1.4.0 opens no album at all. Who: anyone who installs v1.4.0 over this version and later updates again, which a computer allows. Photos they added to an originals album in between don't show in it, and a computer of their own no longer knows whose albums it keeps. Do: stay on this version. After going back: add those photos again, and on the computer choose Start over, then add it again.
- **Somebody who left an album is on its removed list too** (`/removed-people.json` on the album drive also names people who left, with `identity` and `counter` as for a Remove; the format is the same). Who: nobody by itself. A phone on protocol 7 reads such an entry as it reads a Remove, and does not sync with protocol 8 anyway. Do: nothing.

## Protocol 7 (v1.4.0)

`PEER_PROTOCOL` stays 7: no file on a drive changes, and photos keep syncing with older versions.

- **Profile pictures travel sealed on a new channel** (`justus/picture/v2` replaces `justus/picture`; each phone sends an X-Wing public key made at every app start, kept in memory only, and pictures are sealed to it and bound to the connection). Who: an updated phone and one on an older version send each other no profile picture, no change and no removal; each keeps the last one it has. Do: update Justus on both.
- **The six words are called your ID, and your own is in Settings** (a person's sheet shows only that person's; the words are the same as before). Who: two people who compare while one is on v1.3.0 or older: the older app has no ID in Settings and shows "Your words" on the other person's sheet, and it tells the updated person to look on a sheet that no longer has them. Do: update Justus on both phones, or read out "Your words" on the older one and "Your ID" in Settings on the newer one.

- **A computer can keep requests while the Admin's phone is off** (`justus/answer/v1` carries six new messages: `help`, `cardWanted`, `card`, `ask`, `askers` and `letter`; see [ADR 0007](docs/adr/0007-helper.md)). Who: a person on v1.3.0 or older. Their Justus drops the six messages, so as the computer it keeps no requests, and as the person who asks their request reaches the Admin only when the Admin's phone is on, as today. Do: update Justus on the computer and on the phone that asks.

## Protocol 7 (v1.1.0)

- **People can add videos to an album** (a video is a new kind of entry on an album drive: an `.mp4` original, its poster, and metadata that gains `video`). Who: anyone whose phone is on protocol 6 or older: it and an updated phone stop syncing, photos too, and both say which one needs the update. Do: update Justus on every phone; what was added meanwhile then arrives, and nothing is lost. A Remove waits for the update too: a phone still on the older version has not heard of it, so what its owner adds can still reach the removed person. After a Remove, update every phone in the album.
- **Phones prove who they are, and a Remove blocks the person instead of moving the album** (each connection starts with a signed identity proof; an album's drives go only to a proven identity in that album; new peer message `membershipNote`, `note` on the accept, and `people` in `/removed-people.json`). Who: testers on a protocol-7 build from before this change: their phone gives no proof, so it gets nothing of any album, and neither phone says why. Do: install the newest build on every test phone. Nobody on a released version has such a build. An album that moved to new drives after an earlier Remove keeps working. Who else: people on v0.6.0 or older in an album where two members never met (one was let in while the other's phone was off, or both were on for seconds only): after the update those two get no photos from each other until the Admin's updated phone has been on once. Do: open Justus on the Admin's phone after the update.
- **An album stays with the Admin who made it** (peer messages `handover` and `handoverReady` are gone, and so are the calls `photos.handOver` and `photos.stayAdmin`). Who: an Admin on v0.6.0 or older who hands an album to an updated phone: it gives no answer, so their phone keeps saying "Handing…" and they stay the Admin until they tap Stay Admin. Do: tap Stay Admin, or update Justus: that drops the unfinished handover, and the album stays with them. An album handed over before keeps working.
- **People check each other with six words** (`checkCode` is six words, not three; `friends.words` answers `{ theirs, yours }`, not four words made from the pair). Who: two people who compare words while one of them is on v0.6.0 or older: a join request shows only the first three of the six there, and the friend sheet shows other words. Do: update Justus on both phones before you compare.

## Protocol 6 (v0.6.0)

- **Phones publish a post-quantum key for album keys** (`/device.json` on each identity drive gains `xwingKey`: 2432 hex). Who: testers on a protocol-5 build from before this change: their phone does not publish the key, so an updated Admin cannot seal an album key to it. Do: update Justus.
- **An encrypted album's key reaches each person through a keyring drive** (the `accepted` answer gains `keyring`, the keyring drive's key; the Admin's album gains a keyring drive with `/keys/<identity>`; saved asks and album records gain `keyring`). Who: testers on a protocol-5 build from before this change: their phone joins no encrypted album. Do: update Justus.

## Protocol 5 (v0.5.0)

- **An Admin can put a Viewer's ask to add photos away for now** (new drive file `/put-away-asks.json` on the Admin's album drive; a put-away ask is `askPutAway` on the Admin's member row and the Viewer's summary, not `askedToAdd`). Who: testers on a protocol-5 build from before this change: their Viewer phone keeps "Asked Ada …" after a Not now, and their Admin phone has no Not now. Do: update both phones.
- **A friend can decline an invite, and the Admin's album remembers it** (new peer messages `offerDeclined` and `offerDeclinedSeen`; new saved fields `declinedOffers` in `justus.json` and `declinedFriends` on album records). Who: testers on a protocol-5 build from before this change: their Admin phone never shows that a friend declined (it drops the message), and their phone has no Decline. A friend's phone keeps a declined invite until the Admin's phone answers: if that answer is lost on a dropped connection, the Admin's next deliberate invite to that friend is declined once more without showing. Do: update Justus.
- **A friend's invite carries the names of who else is in the album** (peer message `offer` gains optional `others`; saved `offers` in `justus.json` keep it). Who: testers on a protocol-5 build from before this change: their phone sends no names with an invite and keeps none it gets. Do: update Justus.
- **A Viewer's ask to add photos is a new drive file** (`/add-photos-ask.json` on the Viewer's album drive). Who: testers on a protocol-5 build from before this change: their Admin phone never shows the ask, and a Viewer on such a build has no button. Do: update both phones.
- **A handover says who the Admin removed** (the `handover` message's package gains optional `removals`: phone identity -> name, when, who removed them). Who: testers on a protocol-5 build from before this change: a handover from or to their phone carries none, so the new Admin's request cards do not say someone was removed earlier. Do: update both phones before handing over.
- **A handed-over album lists the leaving Admin's drive as an earlier drive** (the next Admin's `/earlier.json` gains the old Admin's drive). Who: testers on a protocol-5 build from before this change. If the next Admin's or the leaving Admin's phone is on an older build, the two photo digests never match, the handover never finishes and the leaving Admin's phone keeps re-sending. Do: update both phones.
- **The next Admin's phone says which photos it holds when it answers a handover** (peer message `handoverReady` gains a required `photos` digest). Who: testers on a protocol-5 build from before this change: an updated Admin's phone drops their phone's reply as the next Admin, so the handover waits. Do: update Justus.
- **A Collaborator's phone records the photos it deleted** (`/deleted-photos/<id>` on the Collaborator's album drive, read with the holding record). Who: internal testers on a protocol-5 build from before this change: a photo their phone deletes never shows on the "still has a deleted photo" line, and their phone keeps saying it has a photo an updated Collaborator deleted until its cache drops it. Do: update Justus.
- **An Admin can hand the album to a Collaborator** (new drive file `/admin.json` on the Admin's drive; new peer messages `handover`, `handoverReady`, `handoverDone`; new `handedOver` answer). Who: testers on a protocol-5 build from before this change: their phone does not follow the handover and the old Admin's phone waits. Do: update Justus.
- **Join asks say which link they came through** (the sealed ask in `/requests.json` invite entries gains `linkEnd`). Who: testers on v0.4.0 or older: their phones and updated phones show "<name> needs to update Justus" and stop syncing. Do: update Justus.
- **The Admin's phone tells a waiting asker the album's name and its own** (new `received` answer on the answer channel). Who: nobody beyond the entry above; v0.4.0 phones are already refused. Do: nothing.
- **A waiting request forgets the names its link carried** (saved asks keep only names the Admin's phone sent; `photos.ask` takes no names). Who: testers with a request waiting from before this update: its row shows no album name until the Admin's phone is next connected. Do: nothing.
- **Handed-over links.** A request made with a link whose Admin handed the album on is answered by the new Admin only on this version (new `handedOver` answer to an asker; an ask made while the Admin's sealing key cannot be read files a placeholder `/requests.json` entry with no `sealedKey`, which older Admins drop). An older phone that asked keeps waiting; an updated phone seals its saved ask again for the new Admin, so it needs no new ask. Who: mixed-version groups. Do: everyone updates.
- **An Admin can end one link** (links in the saved album and in a handover package gain `ended`; new `ended` answer to an asker; an ask whose link end matches none of the Admin's links is turned away, not listed). Who: testers on a protocol-5 build from before this change: a handover to or from their phone drops `ended`, so an ended link works again for the new Admin; and anyone who edited a link's `e=` is turned away. Do: update Justus.

## Protocol 4 (v0.4.0)

- **Invite links are web links** (`https://anderscan.github.io/justus/join/#…`; `justus://join?…` still works). Who: testers on builds from before this change: pasting a new link says it doesn't look right. Do: tap Open in Justus on the link's page, or update Justus.
- **Phones note the photos they showed as a preview** (`/previewed/<id>` on each phone's album drive). Who: internal testers on a protocol-4 build from before this change: their phone shows as not having a photo it showed as a preview. Do: update Justus.
- **Each person has a colour seat** (`/members.json` and `/viewers.json` entries gain an optional `"color"`, written by the Admin's phone). Who: internal testers on a protocol-4 build from before this change. Their colours disagree with updated phones, and an Admin on such a build writes people without a seat until it updates. Do: update Justus.
- **An album from before 2026-10-28 is cleared off the phone's identity drive** after it moved. Who: testers whose first album predates #195. Do: nothing.
- **Join asks are sealed to the Admin's phone** (`/requests.json` invite entries carry `sealedKey`, not `requesterKey`; the identity drive's `/device.json` gains `boxKey`). Who: internal testers on a protocol-4 build from before this change. Their asks are not listed by an updated Admin, and an Admin on such a build does not see asks from updated phones. Collaborators who joined before keep their old drive key in their outbox history: photos they added before stay readable to anyone who knows their friend key until a Remove moves the album. Do: update Justus.
- **Who has each photo** (`/holding.json`, `/held/<id>` on each phone's album drive). Who:
  testers on v0.2.5 or older, already refused by protocol 4. Do: update Justus.
- **People who left or were removed** (`/former.json` on the album drive, written by the Admin; entries may carry `"left": true`).
  Who: testers on v0.2.5 or older, already refused by protocol 4. Do: update Justus.
- **A removed person's phone tells the Admin's phone it deleted its copy** (new peer messages `copyDeleted`, `copyDeletedSeen`; `/former.json` entries from a Remove carry `"album"`).
  Who: testers on v0.2.5 or older, already refused by protocol 4. Do: update Justus.
- **The Admin's phone turns away asks sent after its invite links ended.** Who: testers who
  sent a link before updating. An invite link sent before this update stops getting asks
  through once the Admin has made a link after updating and that newer link has ended. Do: send
  a new link.
- **Removing someone moves the album to new keys** (new drive file `/earlier.json`, new
  `move` field on invite offers). Who: testers on v0.2.5 or older. Their phones show
  "<name> needs to update Justus" and stop syncing with updated phones. Do: update Justus.

## Unreleased · next release after v0.2.1 · peer protocol 3, saved state 2

- **Signed device records** (`/device.json` gains `identityPublicKey` and `identitySig`).
  Who: testers on internal builds from before this change. Their phones show in albums
  without a Friend label and cannot be saved as a friend. Do: update Justus.
- **Viewers** (`/viewers.json` on the album's drive). Who: albums with phones on
  different versions. An older Justus would not list Viewers or count them. Do:
  everyone updates; the newer phone shows "<name> needs to update Justus". A
  Collaborator made a Viewer keeps their photos (`keptVersion`); a build without it
  shows them as a Viewer with no photos.
- **Delete and leave.** Albums can be deleted for everyone and members can leave; phones on
  an older Justus no longer sync with this one. Who: mixed-version groups. Do: everyone
  updates.
- **Android app data moves** out of the cache folder into app storage on first start.
  Who: anyone who installs an older Justus over this one (only possible with
  `adb install -d`); it starts with no albums. Do: update again; the albums come back.
- **Invite links carry an end time** (`e=`). Who: testers on internal builds. An app
  from before this change ignores it, and links made before it never expire.
- **Album keys.** Every album you started moves to a new key on first start; its
  photos stay. Members are dropped. Who: every album owner and member. Do: owners
  send a new invite link; members ask for one.
- **Old invite links** (`justus://join/<key>`) no longer work. Who: anyone holding
  one. Do: ask the album owner for a new link.
- **Saved state** (`justus.json`) is version 2; an older Justus refuses to open it
  ("Update Justus to open your albums."). Who: anyone who downgrades. Do: update.
- **Peer protocol 2.** Phones on an older Justus no longer sync with this one; the
  newer phone shows "<name> needs to update Justus". Who: mixed-version groups.
  Do: everyone updates.
