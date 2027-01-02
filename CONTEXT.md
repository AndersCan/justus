# Justus

Justus is a photo-sharing app that lives on many platforms at once (web, Android, iOS, desktop) — for sharing photos with friends and family, peer-to-peer, with no server and no account. It is not a device-sync or backup tool: it only ever holds photos the user deliberately adds. It is built as a consumer of `@ekrooh/bare` to validate the framework.

## Language

**Photo**:
An item in an album: a still image, or a **Video**. Photos enter the app only through the system picker or another app's share menu (shared photos wait in the inbox until added to an album); Justus never scans a library. A rule about photos holds for videos too, unless it says otherwise.
_Avoid_: media, file, asset

**Video**:
A photo that plays: its record has a `video` field with codec, quality, length and size. The adder's device shrinks it, with the default profile or with High, and only the shrunk copy is stored and shared; the original stays where it was. It enters through the picker, on Android another app's share menu, or a drop or paste in the browser. Its bytes reach another phone only after someone there opens it (on mobile data, after a press on play, unless the album may use mobile data for a video of that size), when that phone keeps everything in the album, or when an album from before album keys moves to new drives. See `docs/adr/0005-video-format-and-playback.md`.
_Avoid_: clip, movie, media

**Share out**:
A file of a photo or video, handed to other apps through the share sheet. Other people's photos go out only of an Originals album, and only while Sharing is on for the person. The file has no location in it, and it is cleared at the next share or app start.
_Avoid_: export, send file

**Sharing**:
Whether a person may save and share what others added to an album. On unless the Admin turns it off for them. See `docs/adr/0012-sharing-per-person.md`.
_Avoid_: permission, download right, export

**Poster**:
The still image that stands for a video in the gallery and before it plays. It is made from the shrunk video and stored where a photo's thumbnail is, so it reaches every phone by itself.
_Avoid_: preview, cover, thumbnail (for a video)

**Cover photo**:
The photo the Admin marked to stand on the album's card, for everybody in the album: `cover` in `/folder.json`. Without one, or while its small picture is not on this phone, the card shows the photo added last whose small picture is. A video can be marked too: the card then shows its Poster. See `docs/adr/0013-cover-photo.md`.
_Avoid_: cover (alone), album picture, thumbnail

**Originals album**:
A Folder whose `/folder.json` says `kind: "originals"`: every photo in it is the picked file, byte for byte, with its place and camera details; videos are shrunk copies as anywhere. The kind is set when the album is made and never changes. An album without a kind holds copies. See `docs/adr/0008-originals-albums.md`.
_Avoid_: full-size album, HDR album, backup

**Mark**:
Who else has an original that is on this phone: `elsewhere`, `notSeenLately` or `onlyHere`. Shown in Settings › Storage.
_Avoid_: status, backup state

**Clear**:
To take an original off this phone while it stays in the album. Only what another phone confirms it has is cleared; opening the photo fetches it again.
_Avoid_: delete, remove, free up

**Folder**:
The peer-to-peer share unit: the creator's drive (holding the membership registry) plus each member's own single-writer drive. A folder is identified by its share key. Users see this as an **Album** (see _User-facing words_); `Folder` remains the code and storage term.
_Avoid_: drive, collection

**Member**:
A device enrolled in a folder with its own drive it can add photos to. That drive belongs to this one folder: a device has a separate drive in every folder it joins, never shared with another folder or with its identity. Enrollment is creator-mediated: the creator records the member's drive key in the registry.
_Avoid_: device, user, peer, writer

**Reader**:
A device that joined a folder read-only by share key — it can view and seed but has its own drive, read by others only to see when it is connected; it cannot add photos. It is a pending joiner, a Viewer the Admin listed in `/viewers.json`, or a removed member.
_Avoid_: guest, viewer

**Creator**:
The member whose device created the folder and owns its registry; the only one who can enroll or remove members.
_Avoid_: owner, host

**Registry**:
The creator-owned membership record mapping members to their drive keys.
_Avoid_: member list, contacts

**Share key**:
The secret that grants access to a folder — the creator drive's key. Anyone holding it can read the folder; writer enrollment additionally records a member's own drive key.
_Avoid_: link, password

**Invite code**:
A random per-album code in the invite link, in place of the share key. It names a swarm topic only the Admin's device and, when the Admin chose one, their helper serve, so a link holder meets nobody else and learns nothing of the album. With a helper they do learn its identity, name and IP address. It grants no access.
_Avoid_: share key, link

**Ask**:
A device's request to join an album through an invite code. It waits until the Admin answers: accepted, the share key travels to the asker over a verified connection and the asker joins; declined, that ask is closed; the device may ask again and the Admin answers the new ask. Both devices must be online at once to deliver the answer, unless the Admin has a helper.
_Avoid_: join request (the older request made with a share key)

**Helper**:
The one device the Admin picks to stand in while their own phone is off. It is a Collaborator in the album or the Admin's own computer, keeps the asks it meets for the Admin and hands the Admin's letters on. It answers nothing itself.
_Avoid_: server, relay, second Admin

**Own computer**:
A computer, or a phone that was added as one (`isPhone`), on the device list its person's phone signed. It gets every album the person is in without being on an album's lists, writes to none, and is shown under the person, not counted. See `docs/adr/0009-a-person-has-devices.md`.
_Avoid_: member, server, backup, instance

**Device list**:
The one text in which a phone says which computers are its person's, and which it shut out. Signed by the phone; the computer agrees with a word of its own.
_Avoid_: certificate, registry

**Takeover**:
A new phone takes the place of a lost one: one of the person's own computers names it, and the old phone has 24 hours to refuse. A refusal undoes it, however late. An album the lost phone was Admin of has no Admin after it. See `docs/adr/0011-a-lost-phone.md`.
_Avoid_: restore, recovery, handover (the ended way to pass an album on)

**Friend link**:
A link with a secret, not an identity, that makes two people friends without an album. One per phone; renewing it ends the old one, and a phone that was replaced answers none. See `docs/adr/0010-friend-link.md`.
_Avoid_: invite link (that one is for an album), contact card

**Card**:
The key an ask is sealed with, signed by the Admin for one helper. The helper shows it to an asker, whose link names the Admin who must have signed it; from any other phone it counts for nothing.
_Avoid_: certificate, contact card

**Letter**:
The Admin's answer to one ask, signed, so the helper can hand it to the asker and cannot change it.
_Avoid_: message, note (a membership note is something else)

**Check code**:
Six words from a 2048-word list, worked out from a phone's identity drive key. The asker's waiting screen and the Admin's request row show the same words, so the Admin can ask which words a person sees before accepting. It proves nothing alone. People see it as an "ID": "Your ID" in Settings, "Ben's ID" on Ben's sheet. A computer has one too: it shows it beside its code, and the phone shows the ID of the computer in the link before it adds it.
_Avoid_: PIN, password, safety number; "check code", "six words" or "public words" as its name in anything a person reads

**Delete note**:
`/deleted.json` in the album's own drive. Only the Admin's device can write it. A phone that reads it removes the album and its photos.
_Avoid_: tombstone

**Archive**:
Hides an album on this phone only. It leaves Your albums and the timeline, and keeps syncing.
_Avoid_: hide, mute

**Gallery**:
The app's view over a folder's photos, ordered and rendered for browsing.
_Avoid_: photo list, feed

**Sync**:
The background replication of photos and the folder index between members' devices over the peer-to-peer network.
_Avoid_: backup, upload, share

**Backend**:
The worklet process that runs on each device: owns the folder's storage and sync machinery, and serves the web layer over the loopback server.
_Avoid_: server, cloud

**Web layer**:
The UI bundle (lit-html + mantaq) that runs in the browser or WebView and talks to the backend over a WebSocket.
_Avoid_: frontend, client, app

**Host**:
The native shell (Android/iOS) that starts the backend, owns system APIs (picker), and injects the session token.
_Avoid_: launcher, wrapper

**Peer key**:
The noise public key of a device's swarm connection. It is random and changes every boot, and it is never a drive key. Presence uses it to tell which member a connection belongs to; the member publishes it in `/device.json`.
_Avoid_: device key, identity key, node id

**Identity drive**:
The device's own keyless drive. It holds `/device.json` and the join-request outbox, and no photos. Peers learn its key over the identity greeting on each connection, so an Admin can read the requests a device filed. The outbox names the drive a joiner asked with only in a form the Admin's phone can open. Each album drive's `/device.json` names the identity drive and carries a signature by it for that drive, and a member's identity is trusted only when that signature checks out.
_Avoid_: own drive, profile drive

**Actor**:
A mantaq state machine that owns a slice of app state. All state in Justus is modeled with actors; views read actor state reactively through `@mantaq/lit`.
_Avoid_: reducer, store, controller

**Admission**:
One person's way into and out of an album on the Admin's phone (`apps/backend/src/members/respond.ts` and `remove-member.ts`): not asked, asking, in the album, removed. An Accept with no waiting request, an Accept after removal and a Remove before someone is in change nothing.
_Avoid_: membership, enrollment

**Encryption**:
Photos are encrypted in transit (Hyperswarm's Noise connections). At rest Justus adds no protection beyond the OS: the corestore, which holds the seed every drive key is derived from, lives in the app's storage dir (Android `filesDir/bare`, iOS `Documents/bare`) and the photo spool in its cache dir; both are plain files, protected only by the OS (Android and iOS encrypt app storage; desktops only with FileVault/LUKS). Album keys live in the app's saved state in that same storage dir, under the same OS-only protection. The storage dir is kept out of OS backups and device transfer, so a new phone starts fresh. Album keys leave the phone only for the person's own computers ([ADR 0009](docs/adr/0009-a-person-has-devices.md)). Each album's drives are encrypted with the album's own random 32-byte key, so a phone holding only the share key (for example from a recorded invite answer) replicates ciphertext and cannot see photos. The key reaches each person the Admin lets in sealed to that phone's own key with X-Wing (ML-KEM-768 with X25519), in a keyring drive the Admin keeps for the album. The accepted answer carries only the keyring's key. A member offline at Accept time reads its sealed key from any phone holding the keyring. Removing someone changes no key and no drive ([ADR 0006](docs/adr/0006-remove-by-list.md)): their identity key goes on `/removed-people.json`, their keyring entry is deleted, and every phone that has heard gives them none of the album's drives. A phone gives an album's drives only to a peer that proved its identity on the connection and belongs to the album; a note signed by the Admin says who is in or out. A phone that has not heard of the Remove still gives the removed person photos. Albums made before this change move once to encrypted drives when the Admin's phone updates. Albums that still live on a phone's identity drive (from before the album drives existed) stay unencrypted until they move off it. Profile pictures travel on their own channel (`justus/picture/v2`): each phone makes an X-Wing key at every app start, keeps it in memory only, and seals its picture to the key the other phone sent, bound to that connection. Not post-quantum: the connections themselves (so names, join requests and answers) and drive signatures.
_Avoid_: e2e encrypted (misleading), end-to-end encrypted, quantum-safe

## User-facing words

The code terms above are precise; the UI uses plainer ones. Never show the left column to users. `docs/voice.md` has the full word list.

| Code / docs term  | User sees                                 | Notes                                                                                                                                                                              |
| ----------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Folder            | **Album**                                 | Create, share, join an album. There is no separate local "albums" feature.                                                                                                         |
| Originals album   | **Originals**                             | The choice when an album is made, beside **Smaller copies**. The line under its name: "Photos are originals. Videos are smaller copies."                                           |
| Clear             | **Clear space**                           | In Settings › Storage. Takes originals off this phone only.                                                                                                                        |
| Creator           | **Yours** (chip), **Admin** (People list) | Manages who is in. One per album, always the person who made it. Can delete others' photos for all. Use their name when it is known, "the Admin" otherwise.                        |
| Member            | **Can add photos and videos**             | Picked on Accept: "Accept, can add photos and videos".                                                                                                                             |
| Remove (photo)    | **Delete**                                | The adder or the Admin. Gone for everyone; no undo.                                                                                                                                |
| Reader            | **Can only look**                         | Sees every photo, adds none.                                                                                                                                                       |
| Archive (album)   | **Archive**                               | This phone only; Restore from Archived.                                                                                                                                            |
| Leave (album)     | **Leave album**                           | Member or Viewer; needs a new invite to come back.                                                                                                                                 |
| Delete (album)    | **Delete album**                          | Admin only; gone from every phone; no undo.                                                                                                                                        |
| Check code        | **ID**                                    | In Settings, on the intro, on a person's or computer's sheet, on the request and the waiting screen, and beside a computer's code. Six words; never "check code" on screen.        |
| Share key         | **Invite link**                           | Copyable link or QR. Opens nothing; the person asks and the Admin accepts.                                                                                                         |
| Registry          | _(hidden)_                                |                                                                                                                                                                                    |
| Profile           | **Profile**                               | Display name (required) + auto colour/initials. Local; shared only with albums you join.                                                                                           |
| Peer connection   | **Connected** (never "online")            | Only who your device can reach right now. In the People list a dot by the name: filled when connected, an empty ring otherwise; its label says "last seen" or "not connected yet". |
| Peer              | **Peer**, on the Peers page only          | Somebody you share an album with, as the phone yours connects to. The page says how it stands with each one: looking, connecting, connected, or where it broke.                    |
| Video             | **Video**                                 | Counted apart from photos: "3 photos and 2 videos".                                                                                                                                |
| Shrinking         | **Shrinking**, **a smaller copy**         | "Shrinking from 90 MB to about 20 MB…". A video that already fits: "Making a copy, about 20 MB…". Never "compress" or "convert".                                                   |
| High (profile)    | **High quality**                          | The switch on a video being added, with the size of each choice. Under a playing video: "Size: 38 MB, high quality".                                                               |
| Default (profile) | **Normal quality**                        | Never named: it is what a video gets unless you turn on High quality.                                                                                                              |
| Poster            | _(hidden)_                                | People see a picture with a play button.                                                                                                                                           |
| Cover photo       | **Cover photo**                           | The Admin's tick in a photo's menu. The album's card shows that photo to everybody.                                                                                                |

**Holding record**:
`/holding.json` and `/held/<id>` in a phone's own album drive: the photos it has a full copy of. A claim the phone makes; it never expires; only that phone withdraws it, by leaving, or once removed, by deleting the album from the phone. Every listed photo carries `holders`, worked out from these records and from when each phone was last connected.

**Last confirmed**:
When this phone last had a connection to a holder's phone. A holder not connected for 3 days or more is listed under "Last had the full photo" with that day; a phone cannot tell off from wiped. A holder with no stored time stays as it is.

**Profile**:
The user's display name and auto-assigned colour, set on first run. No account, email or password. Device labels are derived automatically.

**Connected**:
A member whose device this device has a live connection to. P2P cannot know more than this; mobile carrier NAT means a friend may be using the app yet unreachable.
_Avoid_: online, active
