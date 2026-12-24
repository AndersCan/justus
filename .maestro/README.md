# Maestro flows for Justus

Mobile-UI (Maestro) flows for the Justus Android app. Justus is a WebView app
(applicationId `no.cankode.justus`, namespace `io.justus.app`): MainActivity loads the built web
layer from a Bare worklet's loopback server via a WebView, and the web layer renders lit-html UI.

Run locally with `pnpm test:native` (`scripts/maestro-e2e.sh`). No CI job runs these: device
tests are manual. Everything a browser can show is tested in Playwright with a mocked host
(`e2e/`). The flows are single-device, and an emulator cannot reach another emulator.

## What the flow covers

**first-run.yaml** is one fresh-install pass: intro → name → create album → the new, empty album
(proves the worklet starts inside the APK and answers the WebView), then "Add photos or videos" opens
the system photo picker (web → worklet → host invoke → native picker), and cancelling returns to
the album.
It is one flow on purpose: every check needs onboarding first, and onboarding is the slow part.

## Keeping it fast

Maestro types slowly on Android, so inputs are one character. Taps set
`waitToSettleTimeoutMs: 500`, because the next step already waits for its own screen.

## Reading the WebView

On API 36 the WebView's text is in the native accessibility tree, so flows use Maestro's default
hierarchy. Do not set `androidWebViewHierarchy: devtools`: with it, assertions on web text time
out even though the text is on screen.

## Page-unique strings

- **`Photos`** is the gallery heading, a nav tab, AND the system picker's toolbar title. The
  picker's other labels differ by picker version (`Collections` exists only in the Play-updated
  one, not on the `google_apis` CI image). Prove the picker by our page being covered
  (`notVisible` on our own text), then visible again after `back`.
- Adding happens only inside an album: its button is `Add photos or videos`.
- An empty album says `No photos or videos in this album yet.`

## App lock strings

`scripts/maestro-e2e.sh` sets the emulator PIN to `1111` for the run and clears it on exit.

- `Require unlock to open Justus`: the Settings switch (page-unique). Tapping it opens the system credential prompt.
- `Justus is locked`, `Unlock`: the native lock screen. While it shows, the WebView is invisible, so no web text (`Settings`, the switch) is in the accessibility tree.
- Toasts: `App lock is on`, `App lock is off`.

## Survive check

Not a Maestro flow: `scripts/maestro-e2e.sh` runs it after the suite, twice, without clearing
state. First after wiping the app's cache dir (as Settings → Clear cache does), then after moving
`files/bare` back to `cache/bare` (an install from before albums moved to app storage). Both
times the relaunched worklet must reopen the album "M" from `first-run.yaml` out of the store.
The UI cannot show this: the intro-seen flag lives in web storage keyed by the loopback port,
which changes every launch.

## Manual real-device suite

Run these by hand on a real phone (USB serial, `pnpm test:native <serial>` for the flows; the script refuses a real phone unless `JUSTUS_WIPE_DEVICE=1` is set, because it uninstalls Justus there). They
cover only what the native shell shows: the worklet inside the APK, the Android picker and share
intent, an update keeping data, and the iOS share sheet. Run `first-run.yaml` once on the release
(R8) build too.

- `flows/first-run.yaml`: boot, native photo picker. Run on the release build.
- `flows/share-in.yaml`: Android share intent into an album.
- `walk/update-opens.yaml`: an update keeps the data. Not wired into the script. The flow never
  creates its data, so set it up on the previous release first:
  1. Install the previous release: `adb -s <serial> install <previous.apk>`. Finish onboarding
     and create an album named `Walk` (Start sharing → Album name).
  2. Put the photo on the phone and make the media store list it:
     `adb -s <serial> push e2e/fixtures/share-in/share-a.jpg /sdcard/Download/justus-share-a.jpg`, then
     `adb -s <serial> shell content call --uri content://media/external/file --method scan_volume --arg external_primary`.
  3. In `Walk`, tap `Add photos or videos` and pick `justus-share-a.jpg` in the system picker. The
     tile `View justus-share-a.jpg` shows.
  4. Install this build over it: `adb -s <serial> install -r <this-build.apk>`.
  5. Run the flow, with the copy words from `apps/web/src/copy/en.json` (`app.sharing`,
     `album.see_photos_in_this_album`, and `gallery.view` with the photo's file name):
     `maestro --device <serial> test -e SHARING=Sharing -e ALBUM=Walk -e "SEE_PHOTOS=See photos in this album" -e "TILE=View justus-share-a.jpg" .maestro/walk/update-opens.yaml`
- `ios/ipad-share.yaml`: iOS share sheet on an iPad Simulator, not a real device
  (`node scripts/maestro-ios.ts --ipad`). `node scripts/maestro-ios.ts` runs iOS first-run, also
  on a Simulator.
- `ios/store-captures.yaml`: iPhone Simulator (a Pro Max when there is one), the Settings screen with App
  lock on and the Help screen, for the App Store images (`node scripts/maestro-ios.ts --captures`, or the
  manual `store-captures-ios` workflow). Writes `store-listing/captures/ios/{settings,help}.png`.
- `ios/invite-page.yaml`: iPhone Simulator, invite link in Safari, tap Open in Justus, accept iOS's Open
  prompt, finish the welcome, and reach `Ask to join this album?`. Only iOS check of the
  handoff; the browser spec covers the page alone. Run `node scripts/maestro-ios.ts --invite`.
- App-switcher cover (`MainActivity.kt:267`, FLAG_SECURE): with app lock on, open an album, then
  open the app switcher. The album preview must be blank.

The join and invite flows are browser specs in `e2e/p2p/` (join-flow, invite-back).
