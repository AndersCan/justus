# apps/ios — Justus iOS host

Native iOS shell for Justus (bundle ID `no.cankode.justus`): the Bare worklet, the
IPC host bridge, the `vendor.media` pick plugin, and a full-screen
`WKWebView` whose page is served by the worklet's loopback HTTP server with
cookie auth — the same architecture as `apps/android` (`MainActivity.kt`).
Consumes, read-only, the ekrooh framework's iOS host:

- **`BareHost` + `BareKit`**: the Swift package at the root of
  `https://github.com/AndersCan/ekrooh`, pinned by xcodegen to the exact tag
  matching the installed `@ekrooh/bare` (lockstep). SwiftPM fetches it,
  including the `BareKit.xcframework` binary target; no sibling checkout needed.
- **Native addon xcframeworks**: produced locally by `bare-link --preset ios`
  from `apps/backend`'s dependency graph (bare-* + the p2p stack: rocksdb/
  sodium/udx/quickbit/rabin/simdle/fs-native-extensions).

The app mirrors `ekrooh/examples/ios-app` plus the Android host's 90s debug
handoff timeout (slow cold simulator boots).

## Prerequisites

- Xcode (>= 15) with an iOS simulator, and `xcodegen` (`brew install xcodegen`).
- Network access on the first build (SwiftPM fetches the ekrooh package).

## Build & run (simulator)

From the repo root:

```bash
node apps/ios/scripts/build-ios.ts   # backend bundle + web assets + native addons + xcodeproj
node apps/ios/scripts/run-ios.ts     # pick simulator (first booted iPhone), build, install, launch
node apps/ios/scripts/run-ios.ts --udid <UDID>   # specific simulator
```

`build-ios.ts` regenerates `apps/ios/project.yml` + `justus.xcodeproj` via
xcodegen, so the embedded addon list always matches what `bare-link` emitted
for `apps/backend`'s resolved dependency versions (xcodegen cannot glob
framework dependencies). Simulator builds need no signing team.

## Release

TestFlight and App Store: `docs/release-ios.md` (fastlane lanes in `fastlane/Fastfile`).

## Tests

```bash
xcodebuild test -project apps/ios/justus.xcodeproj -scheme justus \
  -destination "id=<simulator UDID>" CODE_SIGNING_ALLOWED=NO
```

CI runs the `ios` workflow on PRs touching iOS, web, backend or core.

## App lock

Settings > "Require unlock to open Justus" turns the lock on; the choice is the
`UserDefaults` key `appLock.enabled`. Try it on a simulator:

1. Features > Face ID > Enrolled (the simulator has no passcode, so the switch
   stays disabled until Face ID is enrolled).
2. Open Settings in Justus and turn the switch on; choose Features > Face ID >
   Matching Face. A toast says "App lock is on".
3. Go Home, wait 30 s, reopen: the cover shows and the prompt opens. Matching
   Face unlocks; Non-matching Face leaves the cover up.

## Physical device

1. Pair the device (unlock, tap **Trust**), add your Apple ID in Xcode
   (**Settings → Accounts**), and enable **Developer Mode** on the device
   (**Settings → Privacy & Security**).
2. Generate the project with your team. A personal team cannot claim
   `no.cankode.justus`, so give it your own bundle ID:

   ```bash
   DEVELOPMENT_TEAM=XXXXXXXXXX JUSTUS_BUNDLE_ID=com.you.justus \
     node apps/ios/scripts/build-ios.ts
   ```

3. Build, install and launch:

   ```bash
   xcodebuild -project apps/ios/justus.xcodeproj -scheme justus \
     -destination 'id=<device UDID>' -derivedDataPath apps/ios/build/dd \
     -allowProvisioningUpdates build
   xcrun devicectl device install app --device <UDID> \
     apps/ios/build/dd/Build/Products/Debug-iphoneos/Justus.app
   xcrun devicectl device process launch --device <UDID> <bundle id>
   ```

   On first launch, trust the developer under **Settings → General → VPN &
   Device Management**. Free-team installs expire after 7 days.

The iOS Simulator shares the Mac's network stack (unlike the Android
emulator), so a simulator and a physical device can P2P each other.

The worklet is a debug boot with auth off until the loopback handoff
(`handoff.json` in the app's Documents/bare); the gallery is served at the
origin it advertises. The host deletes `handoff.json` after the one page load
(the bootstrap is single-use) and excludes `Documents/bare` and `Documents/bare-cache` from backups.

## Layout

```
app/                     Swift host app (mirror of ekrooh examples/ios-app)
  JustusApp.swift          SwiftUI entry + AppDelegate owning BareRuntime
  BareRuntime.swift        worklet/IPC lifecycle, host plugins, loopback handoff
  ContentView.swift        the page, full screen, under the app lock
  PageView.swift           the WKWebView: counts the keyboard as bottom safe area
  MediaHostPlugins.swift   vendor.media pick (PHPicker)
  ConvertHostPlugin.swift  justus.convert: a JPEG of a photo this page can't show
  Info.plist               ATS local networking + Face ID/local-network/save-to-Photos usage strings
  PrivacyInfo.xcprivacy    App Store privacy manifest: no tracking, no collected data,
                           reasons for UserDefaults, file timestamps, disk space, boot time
scripts/build-ios.ts     asset pipeline (bare-link, bare-pack, web copy, xcodegen)
scripts/run-ios.ts       pick/boot simulator, build, install, launch
scripts/play-video.ts    plays a video in the built app on a simulator, for the `mac` workflow
play-check/              what play-video.ts loads into that app to press play and look
project.yml              xcodegen manifest (regenerated by build-ios.ts)
addons/, Resources/      generated, gitignored
```

## Notes / gotchas

- `bare-link` needs the flat (hoisted) `node_modules` this repo already uses
  (`nodeLinker: hoisted`), and the p2p native addons must stay in
  `apps/backend`'s `dependencies` (not `devDependencies`) or they silently stop
  being linked.
- `Resources/main.core.bundle`, `Resources/WebAssets/`, `addons/`, build output
  and the generated `justus.xcodeproj` are gitignored — never commit them.
- Join links open the app two ways: the `justus://join...` scheme and the
  universal link `https://anderscan.github.io/justus/join/#...`
  (`app/justus.entitlements`, `applinks:anderscan.github.io`). The rule that
  accepts a link is `app/Logic/JustusLinkRule.swift`. The release archive is
  signed ad hoc with the entitlements before export
  (`scripts/sign-entitlements.sh`), and the lane checks that the exported `.ipa`
  still has the domain.
- The iOS host (ekrooh SPM tag, derived from `@ekrooh/bare`) and Android's
  `bare-host` AAR both track the same ekrooh release.
