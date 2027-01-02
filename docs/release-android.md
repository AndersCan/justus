# Releasing Android to Google Play

How a Justus Android build gets from `main` to the Play Store. The work is split
three ways:

- **GitHub Actions** (`.github/workflows/release-android.yml`) runs fastlane on
  a `v*` tag.
- **[fastlane](https://docs.fastlane.tools)** (`apps/android/fastlane/Fastfile`)
  builds and signs the bundle, uploads it to Play's internal track, and later
  promotes it and stages the rollout.
- **Play Console** holds the store listing and the policy forms, and does the
  final review.

Package name (applicationId): `no.cankode.justus`, fixed forever by Play. The
Kotlin `namespace` stays `io.justus.app`. Signing uses **Play App Signing**: Google keeps the
app signing key, and we hold only the **upload key**.

## Release both stores

One run uploads Android and iOS from the same version. With `production` ticked it then promotes on Play and submits to App Review.

1. Merge the version PR (`pnpm bumpy version`).
2. Actions > `release` > Run workflow, on `main`. Any other ref is refused.

The run does this, in order:

- `preflight` checks the ref and the version. With `production` on, it also refuses draft app text
  (`status` in `apps/web/src/copy/en.json`). `promote-android` and `submit-ios` check that too, on the ref
  they run from: when `main` already has newer draft text, run them on the tag `v<version>`.
- `mac-status` looks for a passed `mac/simulator` commit status on this commit. If there is one, `mac` is skipped.
- `mac` otherwise builds the iOS app and runs its tests on a simulator, on one Mac. Pull requests and `main` do not run these.
  The other Mac tests (a video plays in the iOS app, the macOS app, Chrome on macOS) run by hand only:
  `gh workflow run mac.yml --ref <branch>`, after a change to playback, the macOS app or the browser's video encoder.
- `testflight-status` looks for a passed `mac/testflight` commit status on this commit, for this version and test flag.
  If there is one, that build is already on TestFlight: `ios` is skipped, and `ios-production` submits that build.
  Nothing in this repo sets `mac/simulator` or `mac/testflight`: the repository owner sets them from outside, after running
  the same tests and upload on that commit. A status from anyone else is ignored, and without one `release` uses GitHub's Macs.
  With `wait_for_statuses` ticked, both jobs wait up to 90 minutes for a status that is still on its way, so `release` can start
  first and keep its commit when `main` moves on. A failure posted in that time ends the wait at once.
- `android` and `ios` upload to Play internal and TestFlight, only if the simulator tests passed: on `mac`, or on a passed `mac/simulator` status for this commit.
- `ios-production` submits to App Review, only if both uploads succeeded.
- `android-production` promotes on Play, only once Apple has accepted the submission and `hold_android` is off.
- `tag` creates `v<version>` on that commit once both uploads succeeded.

Do not push the tag by hand for this release. A tag you push yourself starts a
second upload.

Inputs:

- `test_build` is off by default: see [Test builds](#test-builds).
- `production` is off by default: the run stops after Play internal and TestFlight, and nothing reaches public users.
- `hold_android` is off by default. With `production` on, it keeps Android on Play internal, to promote by hand once iOS is public.
- `android_rollout`: keep `1`. Phones sync only on equal `PEER_PROTOCOL`, so a partial rollout splits users.

With `production` on and `hold_android` off, Android goes live in the run. iOS waits after approval until a person presses
**Release this version** in App Store Connect, so the stores can run different versions for a while. Phones on different protocols
do not sync in between.

### Both stores at the same time

Phones sync only on equal `PEER_PROTOCOL`, so a version that is live on one store only splits users between the stores.
To send both at once, hold Android:

1. Actions > `release` > Run workflow, with `production` and `hold_android` ticked.
2. Apple approves the submission.
3. Release iOS in App Store Connect.
4. Run `promote-android` on tag `v<version>`, with the version code from the run's summary and rollout `1`.

Each store and each phone still updates at its own pace: Play and App Store review finish at different times, and
phones update when their owners install the new version.

### Test builds

To try `main` before a release: Actions > `release` > Run workflow with `test_build` ticked, or
`gh workflow run release.yml -f test_build=true`. No version PR is needed. Repeat it as often as you like.
A repeat on a commit with a passed `mac/testflight` status uploads to Play only: that commit's build is already on TestFlight.

- The version is the one the pending bump files give (`pnpm exec bumpy status`), applied in the run only: nothing is
  committed or tagged. So every test build is, say, 2.0.0, with a new build number and version code.
- The TestFlight and Play notes name the commit. So does the version in the app's error details: `2.0.0+a3c89ba`.
- Do not merge the version PR before the last test build: after it, the next fix gives a new version (2.0.1).
- Never promote or submit a test build: `promote-android` and `submit-ios` refuse one, by its note. Merge the version PR and run `release` without `test_build` instead: that
  builds the version again, with the whole release note, and tags it.
- Once Apple has approved a version, it takes no more builds.

The version must be above the live App Store version (1.0 when this was written),
or preflight refuses.

Recovery:

- No free Mac: GitHub drops the job after about 15 minutes. `release-rerun` runs the dropped jobs again by itself, up to five times.
  It leaves a real failure alone, and a release you cancelled. To stop a release for good, cancel the run while it is going.
- Re-run the failed jobs from the same run. `tag` accepts an existing tag only on the same commit.
- An earlier version is still in App Review: `ios-production` fails and `android-production` is skipped.
  To replace that version, run `submit-ios` with **replace** ticked and the build number from the `ios` job,
  then `promote-android` with the version code from the `android` job and rollout `1`.
- If one store's production step fails, run `promote-android` (version code from the `android` job) or `submit-ios` (build number from the `ios` job) by itself.

Still by hand in App Store Connect: new legal agreements, changed App Privacy
answers, and review rejections.

---

## Part A: one-time setup

Do this once. Tick items off in a GitHub issue, not in this file.

### A1. Google Play developer account

1. Register at <https://play.google.com/console/signup>. There's a one-time US$25
   fee and identity verification, which can take days.
2. **Personal accounts** created after Nov 2023 must run a **closed test with at
   least 12 testers for 14 continuous days** before Play unlocks production.
   Plan for this: it's usually the longest step. Organization accounts (which
   need a D-U-N-S number) skip it.

### A2. Things the app still lacks

Play rejects or blocks the release without these:

- [ ] **Store assets:** a 512×512 icon and a 1024×500 feature graphic (both in
      the repo). Phone screenshots are rendered by `pnpm store:render`,
      committed, and uploaded by the `play-listing` workflow (A5).
- [ ] **Privacy policy URL**: <https://anderscan.github.io/justus/privacy/> (after merge). It must match
      what we actually do: no server, data stays on devices and with chosen peers.
- [ ] **Target SDK.** Play requires the current target API level, which is
      **36** (Android 16) since 31 Aug 2026. It rises every August; check
      <https://developer.android.com/google/play/requirements/target-sdk>.
      AGP 8.5.2 warns on `compileSdk = 36` but builds. Bump AGP when convenient.

### A3. Create the upload key (do it once and back it up)

```bash
mkdir -p ~/justus-secrets
keytool -genkeypair -v -keystore ~/justus-secrets/justus-upload.jks \
  -alias upload -keyalg RSA -keysize 2048 -validity 10000
```

- Store the `.jks` file and both passwords in a password manager. Losing the
  upload key isn't fatal (Play support can reset it), but it costs days.
- **Never commit it.** `*.jks` and `apps/android/keystore.properties` are
  gitignored.
- For local release builds, copy `apps/android/keystore.properties.example` to
  `apps/android/keystore.properties` and fill it in. `storeFile` is relative to
  `apps/android/`.

### A4. GitHub secrets

Create a GitHub **Environment** named `play` (Settings → Environments), then add
these secrets to it:

| Secret                          | Value                                                    |
| ------------------------------- | -------------------------------------------------------- |
| `JUSTUS_UPLOAD_KEYSTORE_BASE64` | `base64 -i ~/justus-secrets/justus-upload.jks \| pbcopy` |
| `JUSTUS_UPLOAD_STORE_PASSWORD`  | keystore password                                        |
| `JUSTUS_UPLOAD_KEY_ALIAS`       | `upload`                                                 |
| `JUSTUS_UPLOAD_KEY_PASSWORD`    | key password                                             |
| `PLAY_SERVICE_ACCOUNT_JSON`     | contents of the service-account JSON key (A7)            |

Leave the environment **variable** `PLAY_RELEASE_STATUS` unset (or `completed`).
Production already has a release, so new releases go out as `completed`.

Optionally add yourself as a required reviewer on the `play` environment, so
every release build waits for a click.

### A5. Create the app in Play Console

1. Play Console → **Create app**. Name: Justus. Package name: `no.cankode.justus`
   (must equal `applicationId`). Type: App, Free. Accept the
   declarations.
2. Fill in **Dashboard → Set up your app**. Every item is required:
   - **Privacy policy** URL (from A2).
   - **App access:** all functionality is available without login.
   - **Ads:** No.
   - **Content rating** questionnaire. Category: Social / communication. Users
     can share photos with each other, so answer the user-generated-content
     questions honestly.
   - **Target audience:** 18+ (avoids the Families policy).
   - **Data safety:** no data is collected or shared with us. Photos travel
     peer-to-peer, encrypted in transit (Hyperswarm / Noise). Users can delete
     their data in the app. Re-read `vision.md` and make sure the form matches
     the code.
   - **Government / financial / health apps:** No.
3. **Store listing:** the text lives in the repo, in
   `apps/android/fastlane/metadata/android/en-US/` (`title.txt` max 30 chars,
   `short_description.txt` max 80, `full_description.txt` max 4000, each
   release note max 500). CI fails a PR that goes over these (`pnpm
   check:play-listing`). Edit it
   there; once the version it describes is public on Play, run the `play-listing` workflow from `main`. It publishes the text with
   `fastlane listing` (needs A6 and A7). The committed
   phone and tablet screenshots go up with it. Every
   screenshot needs `approved: true` in `apps/android/fastlane/store-screenshots.json`:
   phone images by name, the tablet and Chromebook sets by path. The 512×512 icon
   (`images/icon.png`) and 1024×500 feature graphic (`images/featureGraphic.png`)
   are rendered from their `.svg` sources by
   `node apps/android/scripts/render-store-art.mjs` (design checked out at `../design`,
   or pass its path). Phone screenshots:
   `pnpm store:render` (design checked out at `../design`)
   draws the five images in `store-listing.json` into `store-listing/out/play/`: the
   first three are one drawn scene with no captures, the others frame captures from
   `store-listing/captures/android/`. Copy them into `images/phoneScreenshots/` and
   commit them; the lane skips every screenshot when that folder holds anything but
   the five names at 1080×1920 RGB. No workflow publishes them to the `store-screenshots` GitHub release any more; `pnpm site:build` still downloads the copies already there, so upload new ones by hand (`gh release upload store-screenshots <png files> --clobber`) when the listing changes.
   The 7-inch, 10-inch and Chromebook sets (`images/sevenInchScreenshots`, `tenInchScreenshots`, `chromebookScreenshots`) are captured by the manual `store-captures` workflow, not by `fastlane screenshots`. Running `bash scripts/store-captures.sh <serial> seven|ten|chromebook` from `apps/android` writes the set straight into `images/`; from the workflow, unzip the `store-captures-<profile>` artifact into `apps/android/fastlane/metadata/android/en-US/images/`, then commit it. Retake them with the phone set whenever the app's screens change. `fastlane listing` checks them (`scripts/check-play-listing.mjs`) and uploads the 7-inch and 10-inch sets. Chromebook has no upload type in supply, so after `fastlane listing` add the `chromebookScreenshots` PNGs by hand in Play Console > Store listing > Chromebook.

### A6. First upload (manual, required once)

The Play Developer API, and so fastlane, can only change an app that already has
a build. The first bundle must go through the Play Console UI.

1. Run the workflow: GitHub → Actions → **release-android** → _Run workflow_,
   `version_name` = `0.1.0`, **untick `upload`**. This builds with versionCode 1
   and skips Play.
2. Download the `justus-android-aab` artifact and unzip it to get
   `app-release.aab`.
3. Play Console → **Testing → Internal testing → Create new release**.
   - Accept **Play App Signing** when asked (Google generates the app signing
     key; our `.jks` becomes the upload key).
   - Upload `app-release.aab`, add release notes, and roll out to internal
     testing.
4. Add your Google account as an internal tester, install from the opt-in link,
   and check that the app boots on a real arm64 phone.

### A7. Give fastlane access to Play

1. **Google Cloud:** create (or pick) a project and enable the **Google Play
   Android Developer API**. Create a service account (skip the role steps),
   then _Manage keys → Add key → JSON_. Save it as
   `~/justus-secrets/play-service-account.json` and in the password manager,
   then paste its contents into the `PLAY_SERVICE_ACCOUNT_JSON` secret (A4).
2. **Play Console → Users and permissions → Invite user**: the service-account
   email, no access expiry. Under App permissions → Add app → Justus, grant:
   - View app information (read-only)
   - Release to production, exclude devices, and use Play App Signing
   - Release apps to testing tracks
   - Manage testing tracks and edit tester lists
   - Manage store presence (needed for `fastlane listing`)
3. Check the key from your Mac (`brew install fastlane` once; the system Ruby
   is too old for the Gemfile):
   ```bash
   cd apps/android
   fastlane run validate_play_store_json_key json_key:~/justus-secrets/play-service-account.json
   ```
4. **Status is `completed`.** Production already has a release, so leave
   `PLAY_RELEASE_STATUS` unset or set it to `completed`.

### A8. Closed test (personal accounts only)

1. Play Console → **Testing → Closed testing**: create a track and add at least
   12 testers (a Google Group or an email list).
2. Promote a build to it: `fastlane promote from:internal to:alpha` (`alpha` is
   Play's closed track), or use the Console. Testers must opt in
   and stay opted in for 14 days.
3. Then **Dashboard → Apply for production access**.

---

## Part B: every release

Two rules for versions and notes. The release PR comes only from `pnpm bumpy version`;
never hand-edit a version (the one exception: 0.6.0 was raised to 1.0.0 to catch up with
the App Store). A user-visible change needs a bump file for
`@justus/android` with a `[user]:` line, or it gets no release note. For a minor or
major release, write that bump file with `minor` or `major` instead of editing
`package.json` (see [.bumpy/README.md](../.bumpy/README.md)). The `bumpy`
job in `.github/workflows/ci.yml` fails a version PR whose package versions differ
from what `pnpm bumpy version` gives on the base branch.

1. **Gate locally.** `vp check`, `vp run -r test`, and `pnpm test:native`
   (Maestro on the arm64 AVD). The release workflow repeats only the check and
   unit tests before uploading; it runs no Maestro, so the local device run is
   the only one. Release builds also differ from the debug APK (no WebView
   debugging, 15 s handoff deadline instead of 90 s), so step 3 still matters.
2. **Build and upload:** run `pnpm bumpy version` (folds the bump files into
   `apps/android/CHANGELOG.md` and sets the version), merge that, then push tag `vX.Y.Z`, or run the workflow with
   `version_name`. CI runs `fastlane internal`, which:
   - sets `versionCode` to one above the highest code on any Play track, so a
     code is never reused, even after a manual upload;
   - takes `versionName` from the tag or input;
   - builds the signed bundle, refuses an unsigned one, and uploads it to the
     **internal** track with a release note made of the `[user]:` lines of that
     version's section in `apps/android/CHANGELOG.md` (`node scripts/release-note.ts <version>`
     prints it; none → "Bug fixes and improvements."). The run summary shows it. The note
     must fit Play's 500 characters: `node scripts/check-copy-release.ts note <version>`
     fails, naming the line, when a `[user]:` line is too long or would be left out;
   - does not upload the listing or screenshots; run `fastlane listing` for that.
3. **Smoke-test** the internal build on a real arm64 phone (install from the
   Play internal-testing link).
4. **Promote to production with a staged rollout.** Normal route: Actions >
   `promote-android` > Run workflow, with the internal version code and rollout
   (`0.1` = 10%). Raise it later by running the workflow with action `rollout`.
   Fallback, from `apps/android`:
   ```bash
   fastlane promote from:internal to:production version_code:13 rollout:0.1
   fastlane rollout rollout:0.5                               # 50%
   fastlane rollout rollout:1                                 # 100%
   ```
   To halt a bad rollout, use Play Console → Production → _Halt rollout_.
5. **Release notes:** automatic (step 2), from the `[user]:` lines in bump files. `fastlane promote` keeps the internal release's notes. To change the note of a build that is already in production,
   change its section in the changelog and run `promote-android` with action `note`.

### When an ekrooh release lands

Bump `@ekrooh/bare` and the `bare-host` AAR together (see `AGENTS.md`), run the
full gate, and only then cut a store release.

---

## Troubleshooting

| Symptom                                                               | Cause / fix                                                                                                   |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| fastlane: _"app-release.aab is unsigned"_                             | `JUSTUS_UPLOAD_*` secrets are missing, or the job isn't using the `play` environment.                         |
| Play: _"Version code N has already been used"_                        | A code exists on a track fastlane doesn't read. Pass `version_code:` to the `build` lane.                     |
| Play: _"Only releases with status draft may be created on draft app"_ | App not yet published: set `PLAY_RELEASE_STATUS=draft` (A4).                                                  |
| Play: _"Package not found"_ / 403                                     | First upload not done (A6), or the service account lacks permissions (A7).                                    |
| Play: _"signed with the wrong key"_                                   | The bundle wasn't signed with the registered upload key. Check the keystore secret.                           |
| Play: target API level error                                          | Bump `compileSdk`/`targetSdk` in `apps/android/app/build.gradle` (A2).                                        |
| Warning: _"Store screenshots failed"_                                 | The emulator step failed; Play kept its old screenshots. Check the `store-screenshots` artifact and step log. |
| App crashes on launch in release only                                 | A missing native library in the AAR, or a 32-bit device (ekrooh#46).                                          |

## Local release build

```bash
cd apps/android
fastlane build                 # signed bundle, verified (needs keystore.properties)
fastlane internal              # build + upload to internal (needs the Play JSON key)
./gradlew :app:bundleRelease   # → app/build/outputs/bundle/release/app-release.aab
jarsigner -verify app/build/outputs/bundle/release/app-release.aab
```

Without `keystore.properties` (or the env vars) the bundle builds **unsigned**.
That's fine for checking the build, but Play won't accept it.
