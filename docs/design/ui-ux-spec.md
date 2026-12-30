# justus UI/UX spec — first run, p2p onboarding, color & theme

> Status: proposal (v1) for review. Grounded in `vision.md` +
> `vision.md.technical.md` and the current web app (`apps/web`: routes
> gallery `/`, sharing `/sharing`, settings `/settings`; lit-html views;
> Mantaq machines for folders/gallery/requests/sync; semantic tokens in
> `uno.config.ts`). Screens not yet built are marked **[future]**; anything
> that depends on an unresolved product decision is marked **⚠ open**.

The design promise, from `vision.md`: **"no servers" must be legible in the UI
itself** — a non-technical user should be able to explain, from the interface
alone, that their photos never touch a server. Every choice below serves that.

---

## 1. Opening / first-run — the "no servers" moment

First-run is where trust is established or lost. Most apps open with a login
screen; justus must instead make the _absence_ of one the headline.

### Screen: Welcome (`/welcome`, shown once per install)

Layout (single column, mobile-first):

1. **App mark + name**, one-line promise:

   > _Your photos, passed directly between your devices and people. No server
   > ever holds them._

2. **The diagram** (the centerpiece). A minimal animated motif:

   ```
   ┌────────┐  photos move   ┌────────┐
   │ 📱 you │ ─────────────▶ │ 👥 peer│      ✕ no cloud between
   └────────┘   directly     └────────┘
   ```
   - Two device shapes with a moving dot on the connecting line.
   - A deliberately "crossed-out cloud" glyph sits off-path with the label
     _"no relay · no account · no upload"_.
   - Animation is subtle (2s loop); it must read as _information_, not
     decoration. Respect `prefers-reduced-motion`.

3. **Intro cards** (swipeable, skippable, one idea each; replaces the three-bullet list):
   1. **No servers.** The only card for a person who came from an invite link. Photos go from your phone to the phones of the people you share with.
   2. **No accounts.** Your ID, six random words, is what identifies you: a name can be typed by anyone. Settings shows it too.
   3. **You decide who joins.** The link alone shows no photos; the Admin accepts each person who wants to join.

   The rest live in Help ("What is Justus?", "Do I need WiFi?", "Is Justus a backup?").

4. **Profile step** (required, after the cards): display name plus an auto
   colour/initials avatar. Copy states the name is shared only with albums you
   join, never a server. Editable later in Settings.

5. **Choose:** primary **"Create an album"**, secondary **"Join with an invite link"**.

### Why this works as a privacy argument

- The claim is falsifiable _in the UI_: there is no login form anywhere, the
  diagram shows the entire data path, and the persistent no-server indicator
  (§3.4) stays visible afterwards.
- We do not say "end-to-end encrypted" as a substitute for architecture — the
  honest claim is structural (_no place for data to go_), which matches the
  technical vision's "verifiable: nowhere for data to tunnel to".

### Empty states after first-run

- Gallery empty state repeats the diagram in miniature: _"Photos appear here
  when you add them — they stay on this device until you invite someone to the album."_
- Requests empty state: _"No pending requests. When someone with the invite
  link asks to add photos, you approve it here."_

---

## 2. P2P onboarding + in-app training

Onboarding is not a wall of text up front — it is a **sequence of short
lessons delivered at the moment each quirk becomes real** ("just-in-time"
training). Each lesson: ≤3 sentences + one visual, dismissible, never modal
more than once.

### 2.1 First-run flow (task-oriented)

1. **Intro cards** (§1), skippable.
2. **Profile** (name required).
3. **Create an album or join with an invite.**
4. **Add first photo** → lands in the album with provenance chip _"only on this
   device"_.
5. **Invite someone** → invite surface (copy link, show QR, paste fallback).

Albums: a user creates and joins as many albums as they like, each with its own
people and invite. The Albums tab lists them all with New album and Join; the
Photos tab shows one album at a time, headed by its name, with a switcher when
there are several. Joining or creating lands in that album.

### 2.2 The five lessons (in-app training set)

| #                           | Trigger                                              | Lesson (copy sketch)                                                                                                                   | Visual                                  |
| --------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| L1 **No server**            | end of Welcome                                       | "There is no website behind justus. Your photos move device-to-device. If this app vanished tomorrow, your photos would not."          | crossed-out-cloud motif                 |
| L2 **Peers hold your data** | first successful share to a peer                     | "Maya's device now holds this photo too. Anyone with the folder can see everything in it — share accordingly."                         | folder card with peer avatars appearing |
| L3 **Offline-first**        | first offline capture / sync-pending state           | "You're offline — fine. Your photo is saved here and marked ⏳ _waiting_. It travels next time you're near a peer who has the folder." | sync-pending chip animating to ✓        |
| L4 **Eventual consistency** | first observed cross-peer edit/delete reconciliation | "Devices compare notes when they meet. Last change wins, and the activity log shows what happened."                                    | two timelines converging                |
| L5 **Who can see what**     | first new member approved                            | "Nils can now add photos to _Spain 2026_. Like everyone with the invite link, Nils sees every photo, past and future."                 | membership roster                       |

### 2.3 Joining an album

- Invite = link, QR (in person), or pasted key. All carry the same share key.
- Requester sees the album name, the Admin's name, and member count, and must
  confirm: _"You'll see every photo in this album, old and new, and a copy is
  kept on this phone. People in the album can see when you have Justus open."_
  The invite alone grants viewing; approval is only needed to add photos.
- After joining, the requester sees _"You can look, but not add anything yet."_
  naming the Admin who needs to approve.
- Admin approves on the album's People page (§2.6).
- The Admin's device decides who can add photos. If it is lost, no one new can be
  approved; existing members keep their photos. State this plainly in Help.
  Admin transfer is tracked in a GitHub issue, not designed here.

### 2.4 Training surfaces

- Intro cards (§1) cover the basics once. Just-in-time lessons L2–L5 still fire
  at their trigger and are not repeated in the intro. Lessons render as a
  dismissible card anchored to the relevant region, remembered locally.
- A permanent **Help** section (a row in Settings that opens its own page)
  replays the intro and lessons, and holds the Q&A (§2.5).
- **Audit affordance:** _"Where are my photos?"_ lists each album × which peers
  hold it × last contact, footer: servers involved **0**.

### 2.5 Help Q&A

Short answers: Why can't I see Maya's new photos? Why is it stuck on "waiting"?
Do I need WiFi? What if I lose my phone? What can the Admin see and do?

**WiFi / connection advice** (accurate to the cause): mobile carriers often
randomise network addresses (NAT), so two devices both on mobile data may fail
to find each other; one device on WiFi usually fixes it. Sync happens only
while two members both have Justus open and reachable.

**Failed-connection hint:** after about 30s of trying to reach a member without
success, the connection indicator shows a calm hint, not a modal: _"Can't reach
Maya. If you're both on mobile data, ask one of you to switch to WiFi."_ It is
time-based; the app does not try to detect the network type.

### 2.6 One page per album, People and presence

- An album has one page: its photos. Everything about it opens from there, with a
  back link that names where it leads. Albums are listed only under Photos, where
  New album and Archived live too.
- **People** on the album page shows the faces of who is in it and opens the People
  page: requests to join first, then the members, then Advanced. A request also
  shows as a row above the photos and as a count on Sharing.
- A button that opens a text field opens it in a sheet (`modalDialog()`), never in the page: the
  sheet stays above the on-screen keyboard. Only a field that is always on the page stays in it.
- Tapping a person opens one sheet with everything about them, in one list with a line
  between rows. The Admin's "This is my computer" switch comes right under "Can add photos
  and videos". It holds for all the Admin's albums where that person can add photos. On or
  off, the text under it says who can see the computer's name and internet address. Remove,
  Report and Block come last. While an answer has not reached that computer,
  one line on the album list, the album and its People page says to keep Justus open.
- **Your computers** in Settings lists the computers picked with that switch, each Connected
  or Not connected, by the same 30 second rule as the people of an album. When the Admin lets
  someone in or removes someone while the album's computer is unreachable, a dialog with OK
  says so: that computer goes on with the people it knew until it hears.
- **Invite people** opens one sheet that sends one link, the one that ends last. The top says
  what that link is doing: nothing sent yet (three steps), works until a time, or off. The time
  shown always belongs to the link the buttons send, copy or show as a QR code.
  How long a link is valid stands above the send button and is picked before sending; for another
  time, turn it off and send a new one. That choice and the QR code swap in the same sheet; a tap
  on a time goes back to the link, and so does Close.
  Active links, each with Turn off, come last.
- **Sharing** shows who waits for you, then the albums you want to join, then the albums
  you are Admin of, then joining with a link. A tap on one of your albums opens its People
  page with the invite sheet on it.
- Leave album and Delete album sit last in the album's menu, below a line.
- Wording is **connected**, never "online": it means "your device can reach
  them right now".
- Presence is visible to all members and is disclosed in the join consent.

## 3. Visual system (implemented)

Neutral, photo-first, light and dark via `prefers-color-scheme`. Content (the
photos) carries the color; chrome stays quiet.

- **Brand:** indigo `#4B3FD6` (dark mode `#8B7CF6`) is the accent; coral
  `#FF8A5B` appears only as the dot in the just·us wordmark (`views/wordmark.ts`,
  sources in `assets/brand/`), one per screen. Coral is never text. Every
  main button uses `--action` (deep coral `#BD4A22`, white text), at most one in
  view. Indigo marks what is selected, focus and links.
  App icons for iOS and desktop: `node scripts/render-app-icons.mjs`; Android
  and Play art: `apps/android/scripts/render-store-art.mjs`.
- **Tokens** are CSS variables in `apps/web/src/design/justus/design.css`,
  exposed as Uno colors in `uno.config.ts`: `canvas`, `surface`, `subtle`, `line`, `fg`,
  `muted`, `accent`, `accent-strong`, `accent-soft` (selected items, chips),
  `on-fill` (text on a solid accent/danger fill), `brand`, `danger`, `ok`,
  `warn`, and `danger-fg`/`ok-fg`/`warn-fg` for status text (the fill shades
  are under 4.5:1 on white). Views use these names only, never literal colors.
- **Trust colors** (`trust-green/amber/red`) are reserved for connection state.
  Their only consumer is the connection indicator.
- **Components** are Uno shortcuts: `ui-card`, `ui-btn-primary`, `ui-btn-ghost`,
  `ui-input`, `ui-label`.
- **Shell:** left rail at `md+` with the wordmark, bottom tab bar below it.
  No top bar on mobile; a canvas-colored strip covers the status-bar inset. Primary routes: Photos
  (Albums, All, Added by me), Sharing, Settings; Help is a row in Settings.
- **Grid:** tight 2px gutters, month headers, captions and remove only on
  hover for pointer devices. Share is a button in the photo's full view; Details, and Delete last,
  are under More options, with Save, Copy and Report.
- **Video:** its tile shows the poster with the length. The full view shows the poster and a
  play button with the length and size; nothing is fetched before the video is opened. A video already on this
  phone starts by itself, and so does one on a connected phone; on mobile data that one waits for a press on play,
  unless its album may use mobile data for a video of that size. The same holds when the phone
  goes to mobile data while it plays: it goes back to its play button, unless the person pressed play or turned its
  sound on. With less motion asked for, every video waits. Until the person chooses, it starts silent and a
  press on play has sound. The speaker button that a silent video shows, or mute and unmute in the video's own
  controls, is one saved choice for every video and the next launch. After an unmute, videos start with sound;
  if the browser refuses, that video starts silent and the choice stays; refused again, it shows the play button. After a mute, every video is silent,
  also on a press on play. One button adds both. What is
  being added shows as one list under it, with one count: a row for the photos of a pick, and a row per
  video with its poster, the size of the picked file and of the copy, progress, Cancel or Retry, and a High quality switch that says the size it would give when High is offered.
- **Software by others** is listed at the end of Help, one closed row for each library.
- **Theme:** follows the system by default; a header/rail toggle cycles
  Auto → Light → Dark and persists to `localStorage` (`utils/theme.ts`, applied
  to `<html data-theme>` before first paint).
- Touch targets are at least 44px; motion respects `prefers-reduced-motion`.

## 4. Not yet built

Tracked as GitHub issues, not specs: the audit screen ("Where are my photos?"),
people/search.
