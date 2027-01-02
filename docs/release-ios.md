# Releasing iOS to the App Store

How a Justus iOS build gets from `main` to the App Store. The work is split
three ways:

- **GitHub Actions** (`.github/workflows/release-ios.yml`) runs fastlane on a
  `v*` tag (once `APP_STORE_RELEASES` is on) or by hand. Its iOS jobs run on
  `macos-15` with Xcode 26.3, so builds use Xcode 26.3 and the iOS 26 SDK. Apple
  requires the iOS 27 SDK from April 2027; then the iOS jobs move to Xcode 27.
- **[fastlane](https://docs.fastlane.tools)** (`apps/ios/fastlane/Fastfile`)
  archives and signs the app, uploads it to TestFlight, and uploads the listing.
- **App Store Connect** holds the app record, the privacy and age-rating forms,
  and sends the version to App Review.

Bundle ID: `no.cankode.justus`, fixed once the first build is uploaded. Signing is
automatic through an App Store Connect API key: Xcode creates the distribution
certificate and profile, so no certificate is stored in the repo or in CI.

To release both stores in one run, see
[Release both stores](release-android.md#release-both-stores).

---

## Part A: one-time setup

Do this once. Tick items off in a GitHub issue, not in this file.

### A1. Apple Developer Program

1. Enroll at <https://developer.apple.com/programs/enroll/>. US$99 a year; the
   Apple ID needs two-factor authentication.
2. **Individual** shows your own name as the seller in the store. An
   **organization** shows its legal name but needs a D-U-N-S number, which can
   take days. Choose before enrolling: switching later means contacting Apple.
3. Approval usually takes one or two days.

### A2. Register the app

1. [Certificates, IDs & Profiles](https://developer.apple.com/account/resources/identifiers/list)
   → Identifiers → **+** → App IDs → App. Bundle ID (explicit):
   `no.cankode.justus`. Tick **Associated Domains**, the only capability needed:
   with it a Justus link opens the app ([ADR 0014](adr/0014-links-open-the-app.md)).
   Without it the export fails.
2. [App Store Connect](https://appstoreconnect.apple.com/apps) → **+** → New App.
   Platform iOS, name `Justus: Private Family Photos` (from
   `apps/ios/fastlane/metadata/en-US/name.txt`), primary language English (U.S.),
   bundle ID `no.cankode.justus`, SKU `justus`, full access.
3. Business → Agreements: the Free Apps agreement is active once the
   membership is. Paid apps or in-app purchases would need the Paid Apps agreement,
   tax and banking; Justus needs none of them.
4. Business → **Digital Services Act**: declare whether you are a trader. A
   trader's address, phone and email are shown on the EU store page. Without the
   declaration the app is not offered in the EU.

### A3. App Store Connect API key

1. Users and Access → Integrations → App Store Connect API → **Generate API Key**.
   Name `justus-ci`, access **Admin** (automatic signing must be allowed to
   create the distribution certificate).
2. Download the `.p8` file (only once possible) and note the **Key ID** and the
   **Issuer ID** at the top of the page. Keep all three in a password manager.
3. The **Team ID** is under Membership details at
   <https://developer.apple.com/account>.

### A4. GitHub secrets

Create a GitHub **Environment** named `app-store` (Settings → Environments), then
add these secrets to it:

| Secret              | Value                                       |
| ------------------- | ------------------------------------------- |
| `ASC_KEY_P8_BASE64` | `base64 -i AuthKey_XXXXXXXXXX.p8 \| pbcopy` |
| `ASC_KEY_ID`        | Key ID from A3                              |
| `ASC_ISSUER_ID`     | Issuer ID from A3                           |
| `APPLE_TEAM_ID`     | Team ID from A3                             |

Optionally add yourself as a required reviewer on the environment, so every
release build waits for a click.

### A5. First build

1. Actions → **release-ios** → Run workflow, version e.g. `0.7.0`. It archives,
   signs and uploads to TestFlight. The build number is one above the latest in
   TestFlight.
2. In App Store Connect → TestFlight the build shows after a few minutes of
   processing. `ITSAppUsesNonExemptEncryption` is `NO`, so the build needs no
   export compliance code (see A6).
3. Add yourself under Internal Testing, install TestFlight on two iPhones, and
   check that an album shares photos between them.
4. When releases should follow every tag, set the repository variable
   `APP_STORE_RELEASES` to `true` (Settings → Secrets and variables → Actions →
   Variables).

### A6. Export compliance (encryption)

Justus uses only standard encryption (Noise, X25519, ChaCha20-Poly1305 via
libsodium), not proprietary algorithms. The App Store Connect questionnaire
(App Information → App Encryption Documentation) concluded that no documents are
needed, so Info.plist sets `ITSAppUsesNonExemptEncryption` to `NO` and builds
need no `ITSEncryptionExportComplianceCode`.

Revisit this if the encryption changes (proprietary algorithms). An uploaded
document would then require that compliance code. Also check the questionnaire
again before distributing in a new country:

- **France**: distributing an app with its own encryption there needs a French
  encryption declaration uploaded to App Store Connect. Either upload one or leave
  France out of App Availability.
- United States: mass-market apps with standard encryption may also owe the US
  Bureau of Industry and Security an annual self-classification report. Check
  this for your situation; this file is not legal advice.

### A7. App information and privacy

Under the app in App Store Connect:

- **App Privacy** → Data collection: **No, we do not collect data from this app**.
  Photos go between the members' phones only; there is no server, analytics or
  ads. The privacy policy URL is in `metadata/en-US/privacy_url.txt`
  (<https://anderscan.github.io/justus/privacy/>). `apps/ios/app/PrivacyInfo.xcprivacy`
  says the same in the app bundle; keep the two in step.
- **Age rating**: answer the questionnaire honestly. Users share photos with
  people they choose; there is no public content, chat or web browsing.
- **Category**: Photo & Video, secondary Social Networking
  (`metadata/primary_category.txt`, `secondary_category.txt`).
- **Copyright**: the year and the seller's name, entered by hand.
- **App Review Information**: your name, email and phone (entered by hand), no
  sign-in required. The notes come from `metadata/review_information/notes.txt`:
  they tell the reviewer that trying Justus needs two devices.
- **Pricing and Availability**: Free; choose the countries (see A6 for France).

### A8. Listing text and screenshots

The text lives in `apps/ios/fastlane/metadata/en-US/` (`name.txt` and
`subtitle.txt` max 30 characters, `promotional_text.txt` max 170,
`description.txt` max 4000, `keywords.txt` max 100). App Store Connect needs
only 6.9-inch iPhone screenshots (1320×2868) and scales them down for smaller phones.

1. Render them: `pnpm store:render` (design checked out at `../design`) draws
   the images in `store-listing.json` into `store-listing/out/app-store/`.
   The screens framed in them come from `store-listing/captures/ios/`.
2. Copy the five PNGs into the committed folder and commit them:

   ```bash
   cp store-listing/out/app-store/*.png apps/ios/fastlane/screenshots/en-US/
   git add apps/ios/fastlane/screenshots/en-US && git commit -m "ios: update App Store screenshots"
   ```

3. Upload text and screenshots: run the **listing-ios** workflow from the
   Actions tab (`workflow_dispatch`, `app-store` environment). It runs
   the lane in its `lane` input (`listing` unless you change it) on the branch
   you pick, so run it from `main` after merging. Locally, the same lane runs from `apps/ios` with
   `ASC_KEY_ID`, `ASC_ISSUER_ID` and `ASC_KEY_PATH` set.

   The lane checks there are exactly the five PNGs at 1320×2868; otherwise it
   uploads the text and leaves the screenshots alone.

   `submit-ios` uploads the same text and screenshots with every release (Part B), so this step
   is for the first version, or to see them in App Store Connect before you submit. A version that is live
   or in review takes no changes: between releases there is nothing for `listing-ios` to write to.

   Both also set the age rating from `metadata/app_rating_config.json` (user-generated content
   and parental controls, which is Kid mode: yes, the rest no).
   Both also set manual release. Run the `availability` lane once (workflow input `lane`):
   Free price and every territory except France and China. It fails if
   availability was already set differently, so check App Store Connect first.
   Still manual: App Privacy, copyright, and the review contact (A7).

**Product page header.** `apps/ios/fastlane/creative-assets/en-US/product_page_header.png` is
3840×1646, PNG without alpha. Apple shows it on the product page only on iOS 27 or later. To draw it
again (design checked out at `../design`): `npx playwright screenshot --viewport-size=3840,1646 "file://$PWD/store-listing/header.html" apps/ios/fastlane/creative-assets/en-US/product_page_header.png`.
`submit-ios` and `listing-ios` upload it with the next version. After a change to the header, run `listing-ios`
with lane `header_check` first: it changes nothing and fails when Apple would not take the picture.

Both stores get the same captions, so a caption names nothing that only one phone has (#1436).

### A9. Submit

The review notes (`apps/ios/fastlane/metadata/review_information/notes.txt`) cover guideline 1.2: terms, Report, Block and support.

1. App Store Connect → the app → the 1.0 version: choose the TestFlight build,
   check every field, then **Add for Review** and **Submit**.
2. Review usually takes one to three days. If it is rejected, the reason is in
   the Resolution Center; reply there or fix and upload a new build.
3. Choose manual release on the version page if you want to pick the moment it
   goes live.

---

## Part B: every release

1. Upload the build. For a release to both stores, run `release` (see
   [Release both stores](release-android.md#release-both-stores)). On its own,
   tag as for Android (`git tag v0.8.0 && git push origin v0.8.0`), or run
   `release-ios` by hand with the same version. With `APP_STORE_RELEASES` on,
   `release-ios` uploads the build to TestFlight.
2. Try the build from TestFlight on two phones. To try `main` before a release, make a
   [test build](release-android.md#test-builds).
3. Submit for review. The normal route is Actions > `submit-ios` > Run workflow,
   with the version name and the build number from the upload job.
   It first uploads the committed listing text, screenshots and note to the reviewer (A8). If that fails,
   or one of them is not approved, nothing is submitted; run it again, the screenshots are replaced, not added twice.
   Tick **replace** when a submission is still in review: it is withdrawn first,
   whatever its version, and does not go live. The new one is then submitted.
   If Apple has already started that review ("In Review", not "Waiting for Review"), the run may stop before it changes
   anything: remove the version from review by hand first, or wait.
   Manual fallback: App Store Connect → **+ Version** with the same number, fill
   in What's New, choose the build, and submit for review.
   Run it again for a build that is already in review to set it to manual release,
   if it was submitted to go live by itself.
4. Once Apple has approved it, it waits. To go live: App Store Connect → the app → the version →
   **Release this version**.

## Local builds

```bash
DEVELOPMENT_TEAM=<team id> node apps/ios/scripts/build-ios.ts
cd apps/ios && bundle install
ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=… bundle exec fastlane build version_name:0.8.0
```

The signed `.ipa` lands in `apps/ios/build/release/`. `fastlane beta` also
uploads it to TestFlight.
