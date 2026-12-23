# Justus

Justus is a photo-sharing app that lives on many platforms at once (web, Android, iOS, desktop) — for sharing photos with friends and family, peer-to-peer, with no server and no account. It is not a device-sync or backup tool: it only ever holds photos the user deliberately adds. It is built as a consumer of `@ekrooh/bare` to validate the framework.

## Language

**Photo**:
An item in an album: a still image, or a **Video**. Photos enter the app only through the system picker, the camera, or another app's share menu (shared photos wait in the inbox until added to an album); Justus never scans a library. A rule about photos holds for videos too, unless it says otherwise.
_Avoid_: media, file, asset

**Video**:
A photo that plays: its record has a `video` field with codec, quality, length and size. The adder's device shrinks it, with the default profile or with High, and only the shrunk copy is stored and shared; the original stays where it was. It enters through the picker, on Android another app's share menu, or a drop or paste in the browser, not yet through the camera. Its bytes reach another phone only after someone there presses play, or when the album moves to new drives. See `docs/adr/0005-video-format-and-playback.md`.
_Avoid_: clip, movie, media

**Poster**:
The still image that stands for a video in the gallery and before it plays. It is made from the shrunk video and stored where a photo's thumbnail is, so it reaches every phone by itself.
_Avoid_: preview, cover, thumbnail (for a video)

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
A random per-album code in the invite link, in place of the share key. It names a swarm topic only the Admin's device serves, so a link holder meets nobody else and learns nothing of the album. It grants no access.
_Avoid_: share key, link

**Ask**:
A device's request to join an album through an invite code. It waits until the Admin answers: accepted, the share key travels to the asker over a verified connection and the asker joins; declined, that ask is closed; the device may ask again and the Admin answers the new ask. Both devices must be online at once to deliver the answer.
_Avoid_: join request (the older request made with a share key)

**Check code**:
Three words from a 2048-word list, worked out from a phone's identity drive key. The asker's waiting screen and the Admin's request row show the same words, so the Admin can ask which words a person sees before accepting. It proves nothing alone. People see it as "three words".
_Avoid_: PIN, password, safety number; "check code" in anything a person reads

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
The native shell (Android/iOS) that starts the backend, owns system APIs (camera, picker), and injects the session token.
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
One person's way into and out of an album on the Admin's phone, as an actor (`apps/backend/src/members/admission-machine.ts`): not asked, asking, let in, in the album, removed. Answering a request and removing someone go through it, so an Accept with no waiting request, an Accept after removal and a Remove before someone is in change nothing.
_Avoid_: membership (that machine is a person already in the album), enrollment

**Encryption**:
Photos are encrypted in transit (Hyperswarm's Noise connections). At rest Justus adds no protection beyond the OS: the corestore, which holds the seed every drive key is derived from, lives in the app's storage dir (Android `filesDir/bare`, iOS `Documents/bare`) and the photo spool in its cache dir; both are plain files, protected only by the OS (Android and iOS encrypt app storage; desktops only with FileVault/LUKS). Album keys live in the app's saved state in that same storage dir, under the same OS-only protection. The storage dir is kept out of OS backups and device transfer, so keys never leave the phone and a new phone starts fresh. Each album's drives are encrypted with the album's own random 32-byte key, so a phone holding only the share key (for example from a recorded invite answer) replicates ciphertext and cannot see photos. The key reaches each person the Admin lets in sealed to that phone's own key with X-Wing (ML-KEM-768 with X25519), in a keyring drive the Admin keeps for the album. The accepted answer carries only the keyring's key. A member offline at Accept time reads its sealed key from any phone holding the keyring. Removing someone moves the album to new drives under a new key, and their keyring entry is deleted. The removed phone keeps the earlier keys, so it can still read what the album held when it heard, and photos a member adds before following the move. Albums made before this change move once to encrypted drives when the Admin's phone updates. Albums that still live on a phone's identity drive (from before the album drives existed) stay unencrypted until they move off it. Not post-quantum: the connections (Noise) and drive signatures.
_Avoid_: e2e encrypted (misleading), end-to-end encrypted, quantum-safe

## User-facing words

The code terms above are precise; the UI uses plainer ones. Never show the left column to users.

| Code / docs term  | User sees                                                                             | Notes                                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Folder            | **Album**                                                                             | Create, share, join an album. There is no separate local "albums" feature.                                                                                                                        |
| Creator           | **Yours** (chip), "Started this album" (people list), "You made this album" (caption) | Manages who is in. One per album; handed on when the Admin leaves. Can delete others' photos for all. Never "Admin" on screen, except "the Admin" as a fallback when the owner's name is unknown. |
| Member            | **Can add photos**                                                                    | Picked on Accept: "Accept, can add photos".                                                                                                                                                       |
| Remove (photo)    | **Delete**                                                                            | The adder or the Admin. Gone for everyone; no undo.                                                                                                                                               |
| Reader            | **Can only look**                                                                     | Sees every photo, adds none.                                                                                                                                                                      |
| Archive (album)   | **Archive**                                                                           | This phone only; Restore from Archived.                                                                                                                                                           |
| Leave (album)     | **Leave album**                                                                       | Member or Viewer; needs a new invite to come back.                                                                                                                                                |
| Delete (album)    | **Delete album**                                                                      | Admin only; gone from every phone; no undo.                                                                                                                                                       |
| Check code        | **three words**                                                                       | Shown on the request and the waiting screen. Never "check code" on screen.                                                                                                                        |
| Share key         | **Invite**                                                                            | Copyable link or QR. Opens nothing; the person asks and the Admin accepts.                                                                                                                        |
| Registry          | _(hidden)_                                                                            |                                                                                                                                                                                                   |
| Profile           | **Profile**                                                                           | Display name (required) + auto colour/initials. Local; shared only with albums you join.                                                                                                          |
| Peer connection   | **Connected** (never "online")                                                        | Only who your device can reach right now. In the members list a dot by the name: filled when connected, an empty ring otherwise; its label says "last seen" or "hasn't connected yet".            |
| Video             | **Video**                                                                             | Counted apart from photos: "3 photos and 2 videos".                                                                                                                                               |
| Shrinking         | **Shrinking**, **a smaller copy**                                                     | "Shrinking from 90 MB to about 20 MB…". A video that already fits: "Making a copy that stays about 20 MB…". Never "compress" or "convert".                                                        |
| High (profile)    | **High quality**                                                                      | The switch on a video being added, with the size of each choice. Under a playing video: "Size: 38 MB, high quality".                                                                              |
| Default (profile) | **Normal quality**                                                                    | Named only when switching back: "Starting again in normal quality…".                                                                                                                              |
| Poster            | _(hidden)_                                                                            | People see a picture with a play button.                                                                                                                                                          |

**Holding record**:
`/holding.json` and `/held/<id>` in a phone's own album drive: the photos it has a full copy of. A claim the phone makes; it never expires; only that phone withdraws it, by leaving, or once removed, by deleting the album from the phone. Every listed photo carries `holders`, worked out from these records and from when each phone was last connected.

**Last confirmed**:
When this phone last had a connection to a holder's phone. A holder not connected for 3 days or more is listed under "Last had the full photo" with that day; a phone cannot tell off from wiped. A holder with no stored time stays as it is.

**Profile**:
The user's display name and auto-assigned colour, set on first run. No account, email or password. Device labels are derived automatically.

**Connected**:
A member whose device this device has a live connection to. P2P cannot know more than this; mobile carrier NAT means a friend may be using the app yet unreachable.
_Avoid_: online, active
